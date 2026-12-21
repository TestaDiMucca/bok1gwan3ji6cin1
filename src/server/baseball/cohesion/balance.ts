import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague, readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { readTeamForm } from '#server/baseball/league/stats/team-form';
import { openOffseason } from '#server/baseball/offseason/windows/repository';
import { applyOffseasonWrite } from '#server/baseball/offseason/market/repository';
import { pitchingStrength } from '#server/baseball/offseason/evaluation/valuation';
import { battingValue } from '#simulation/decisions/managers/manager';
import { readManagedCohesion } from './roster.ts';
import {
  frontOfficePolicyRecord,
  saveFrontOfficePolicy,
} from '#server/baseball/offseason/windows/repository';

/** Run matched short seasons in isolated worlds, followed by one market round. */
export async function compareCohesion(seeds: readonly number[]) {
  const results = [];
  for (const seed of seeds) {
    for (const variant of ['off', 'market', 'gameplay'] as const) {
      const directory = mkdtempSync(join(tmpdir(), 'cohesion-balance-'));
      try {
        using db = openLeagueDatabase(directory);
        initializeLeague(db, {
          seed,
          preset: 'short',
          stableCityIds: true,
          calendarTimeZone: 'UTC',
        });
        const season = readSeason(db)!;
        const teams = db
          .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id')
          .all(season.id)
          .map((row) => String(row.team_id));
        inTransaction(db, () => {
          for (const team of teams) {
            const office = frontOfficePolicyRecord(db, team);
            const quirks = office.quirks.filter(({ key }) => key !== 'cohesion');
            if (variant === 'market') quirks.push({ key: 'cohesion', strength: 1 });
            saveFrontOfficePolicy(db, team, office.revision, quirks);
          }
          // Give the same small set of contracts an offseason decision in every variant.
          db.exec(`UPDATE player_contracts SET seasons=1 WHERE status='active' AND id IN (
            SELECT id FROM (SELECT id,row_number() OVER(PARTITION BY team_id ORDER BY player_id) AS n
              FROM player_contracts WHERE status='active') WHERE n<=2)`);
        });
        const initialBands = { strained: 0, mixed: 0, supportive: 0 };
        for (const team of teams) {
          const band = readManagedCohesion(db, team, season.id)?.band;
          if (band) initialBands[band]++;
        }
        const qualityBefore = rosterQuality(db, teams);
        const rosterBefore = rosterIds(db, teams);
        await fastForwardLeague(db, join(directory, 'world.sqlite'), {
          leagueId: season.leagueId,
          limit: { kind: 'complete-season' },
          signal: new AbortController().signal,
          slatePauseMs: 0,
          differentiation: { modifiers: true, quirks: true },
          now: () => Date.UTC(2025, 2, 27),
          acceleratedBatchSize: 96,
          transformFrozenGame:
            variant === 'gameplay'
              ? undefined
              : (game) => ({
                  ...game,
                  analysis: game.analysis && {
                    away: { ...game.analysis.away, cohesion: undefined },
                    home: { ...game.analysis.home, cohesion: undefined },
                  },
                }),
        });
        const form = readTeamForm(db, season.id);
        const scores = db
          .prepare(
            `SELECT g.away_team_id AS away,g.home_team_id AS home,r.away_runs,r.home_runs
          FROM season_schedule g JOIN decided_league_games r ON r.game_id=g.id
          WHERE g.calendar_season_id=? AND g.phase='regular'`,
          )
          .all(season.id);
        const runs = scores.reduce(
          (sum, row) => sum + Number(row.away_runs) + Number(row.home_runs),
          0,
        );
        const teamRuns: Record<string, number> = {};
        for (const row of scores) {
          const away = String(row.away),
            home = String(row.home);
          teamRuns[away] = (teamRuns[away] ?? 0) + Number(row.away_runs);
          teamRuns[home] = (teamRuns[home] ?? 0) + Number(row.home_runs);
        }
        const cold = db
          .prepare(
            `SELECT count(*) AS n,avg(json_extract(m.value,'$.remainingInnings')) AS mean
          FROM game_club_reviews r,json_each(r.review,'$.subjects') s,json_each(s.value,'$.modifiers') m
          WHERE r.season_id=? AND json_extract(m.value,'$.kind')='cold'`,
          )
          .get(season.id)!;
        const now = Date.UTC(2025, 2, 27);
        openOffseason(db, season.id, now);
        const window = db
          .prepare('SELECT phase,round FROM offseason_windows WHERE season_id=?')
          .get(season.id);
        if (!window) throw new Error('The season did not open its offseason.');
        let steps = 0;
        while (
          Number(
            db.prepare('SELECT round FROM offseason_windows WHERE season_id=?').get(season.id)!
              .round,
          ) < 1
        ) {
          if (++steps > 2000) throw new Error('The market round did not complete.');
          const due = Number(
            db.prepare('SELECT next_due FROM offseason_clock WHERE id=1').get()!.next_due,
          );
          inTransaction(db, () =>
            applyOffseasonWrite(db, { kind: 'step', now: Math.max(now, due) }),
          );
        }
        const moves = db
          .prepare(
            `SELECT kind,count(*) AS n FROM offseason_transactions
          WHERE league_id=? GROUP BY kind`,
          )
          .all(season.leagueId);
        const rosterAfter = rosterIds(db, teams);
        results.push({
          seed,
          variant,
          initialBands,
          wins: form.reduce((n, t) => n + t.wins, 0),
          runs,
          teams: form.map(({ teamId, wins, losses }) => ({
            teamId,
            wins,
            losses,
            runs: teamRuns[teamId] ?? 0,
          })),
          coldObservations: Number(cold.n),
          meanColdRemaining: cold.mean === null ? null : Number(cold.mean),
          qualityBefore,
          qualityAfter: rosterQuality(db, teams),
          turnover: [...rosterBefore].filter((id) => !rosterAfter.has(id)).length,
          moves: Object.fromEntries(moves.map((row) => [String(row.kind), Number(row.n)])),
        });
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  }
  return results;
}

function rosterIds(db: DatabaseSync, teams: readonly string[]) {
  return new Set(
    db
      .prepare(
        `SELECT id FROM club_roster WHERE retired=0
    AND team_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(teams))
      .map((row) => String(row.id)),
  );
}

function rosterQuality(db: DatabaseSync, teams: readonly string[]) {
  const rosters = teams.map((id) => readTeamRoster(db, id)!);
  const batters = rosters.flatMap(({ lineup, bench }) => [...lineup, ...bench].map(battingValue));
  const pitchers = rosters.flatMap(({ rotation, bullpen }) =>
    [...rotation, ...bullpen].map((p) => pitchingStrength(p.pitchingProfile)),
  );
  const mean = (values: readonly number[]) =>
    values.reduce((sum, n) => sum + n, 0) / Math.max(1, values.length);
  return { batting: mean(batters), pitching: mean(pitchers) };
}
