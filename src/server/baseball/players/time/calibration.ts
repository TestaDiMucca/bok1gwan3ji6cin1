import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague, readDivisions, readSeason } from '#server/baseball/league/repository';
import { publishRegularSchedule } from '#server/baseball/league/season-publication';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { readDraft, saveDraft, publishDraft } from '#server/application/management/leagues/drafts';
import { applyOffseasonWrite } from '#server/baseball/offseason/market/repository';
import { openOffseason } from '#server/baseball/offseason/windows/repository';
import { finishCareerIntents } from './career.ts';
import { hasPendingWorldTime, processWorldTime, setAgingEnabled } from './clock.ts';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { battingValue, defenseValue } from '#simulation/decisions/managers/manager';
import { pitchingStrength } from '#server/baseball/offseason/evaluation/valuation';
import { projectPlayerSkills } from './projection.ts';
import { readReadiness } from '#server/baseball/players/readiness/repository';
import { capturePlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { evaluatePlayer } from '#server/baseball/offseason/evaluation/valuation';
import { marketPolicy } from '#data/offseason/market-policy';
import { currentSeasonEngine } from '#data/simulation/season-engine';

// Use matched short seasons and quirk-free generation to compare the age policy.
async function run(seed: number, aging: boolean, years: number) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-time-calibration-'));
  try {
    using db = openLeagueDatabase(directory);
    const baseline = Date.UTC(2025, 0, 15, 12);
    db.exec('UPDATE world_time_state SET last_year=2025,tick=0');
    setAgingEnabled(db, aging, baseline);
    for (const [seedOffset, league] of [
      [0, 'continental'],
      [1, 'coastal'],
    ] as const)
      initializeLeague(db, {
        seed: (seed + seedOffset) >>> 0,
        league,
        preset: 'short',
        quirkRatings: false,
      });
    // Keep one ordinary league at a lower tier for market comparisons.
    db.exec(`UPDATE leagues SET classification='earth' WHERE id='coastal';
      UPDATE seasons SET classification='earth' WHERE league_id='coastal'`);
    const disableQuirks = () =>
      db.exec(`
      UPDATE players SET player=json_remove(player,'$.quirks','$.quirkGeneration','$.pepTalk');
      UPDATE managers SET quirks=NULL;
      UPDATE world_parks SET quirks='[]';
    `);
    disableQuirks();
    const results = [];
    for (let year = 0; year < years; year++) {
      process.stderr.write(`  Season ${year + 1}/${years}\n`);
      const now = Date.UTC(2025 + year, 6, 1, 12);
      let batches = 0;
      while (hasPendingWorldTime(db, now)) {
        if (++batches > 1000) throw new Error('World clock exceeded its batch limit.');
        inTransaction(db, () => processWorldTime(db, now));
      }
      const seasons: string[] = [];
      for (const league of ['continental', 'coastal']) {
        const season = readSeason(db, league)!;
        seasons.push(season.id);
        await fastForwardLeague(db, join(directory, 'world.sqlite'), {
          leagueId: league,
          limit: { kind: 'complete-season' },
          signal: new AbortController().signal,
          slatePauseMs: 0,
          now: () => now,
          differentiation: { modifiers: false, quirks: false },
        });
      }
      inTransaction(db, () => {
        finishCareerIntents(db, now);
        for (const season of seasons) openOffseason(db, season, now);
      });
      results.push({ year: 2025 + year, ...measure(db, seasons) });
      if (year === years - 1) break;
      let due = now;
      for (let step = 0; step < 10000; step++) {
        const windows = db
          .prepare(
            `SELECT phase,blocked_reason FROM offseason_windows
          WHERE season_id IN (SELECT value FROM json_each(?))`,
          )
          .all(JSON.stringify(seasons));
        if (windows.length === seasons.length && windows.every((w) => w.phase === 'ready')) break;
        if (windows.some((w) => w.blocked_reason)) throw new Error('Offseason is blocked.');
        due = Math.max(
          due + 30000,
          Number(
            db.prepare('SELECT next_due FROM offseason_clock WHERE id=1').get()?.next_due ?? 0,
          ),
        );
        inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: due }));
        if (step === 9999) throw new Error('Offseason exceeded its step limit.');
      }
      for (const league of ['continental', 'coastal']) {
        const current = readDraft(db, league);
        const draft = saveDraft(db, league, {
          revision: current.revision,
          draft: { ...current.draft, preset: 'short' },
        });
        publishDraft(db, league, draft.revision, undefined, due);
        // Multi-division drafts publish full calendars. Replace the untouched schedule
        // with the existing short calibration format before any game starts.
        const season = readSeason(db, league)!;
        inTransaction(db, () => {
          db.prepare('DELETE FROM scheduled_games WHERE season_id=?').run(season.id);
          db.prepare("UPDATE seasons SET preset='short',preset_override=NULL WHERE id=?").run(
            season.id,
          );
          publishRegularSchedule(db, readSeason(db, league)!, readDivisions(db, league, season.id));
        });
      }
      disableQuirks();
    }
    return { seed, aging, results };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function measure(db: ReturnType<typeof openLeagueDatabase>, seasons: string[]) {
  const list = JSON.stringify(seasons);
  const ages = db
    .prepare(
      `SELECT CAST(json_extract(player,'$.age')/5 AS INTEGER)*5 AS ageBand,count(*) AS players
    FROM players WHERE retired=0 GROUP BY ageBand ORDER BY ageBand`,
    )
    .all();
  const decisions = db
    .prepare(
      `SELECT person_kind,reason,count(*) AS count FROM career_year_reviews
    GROUP BY person_kind,reason ORDER BY person_kind,reason`,
    )
    .all();
  const career = db
    .prepare(
      `WITH careers AS (SELECT p.role,p.retired,st.player_id,count(DISTINCT st.season_id) AS seasons
    FROM stats_player_totals st JOIN players p ON p.id=st.player_id
    JOIN seasons s ON s.id=st.season_id JOIN leagues l ON l.id=s.league_id
    WHERE l.competition_kind='ordinary' AND st.phase='regular' GROUP BY p.role,st.player_id)
    SELECT role,retired,seasons,count(*) AS players FROM careers GROUP BY role,retired,seasons ORDER BY role,retired,seasons`,
    )
    .all();
  const exposure = db
    .prepare(
      `WITH years AS (
    SELECT player_id,world_year,count(*) AS games FROM injury_game_exposure GROUP BY player_id,world_year
  ) SELECT count(*) AS playerYears,sum(games<40) AS belowReviewMinimum,
    sum(games>=40) AS eligibleForReview FROM years`,
    )
    .get();
  const performance = db
    .prepare(
      `SELECT count(*) AS games,sum(run.away_runs+run.home_runs) AS runs
    FROM league_game_results r JOIN league_game_runs run ON run.game_id=r.game_id
    JOIN scheduled_games g ON g.id=r.game_id WHERE r.counts_stats=1
    AND g.season_id IN (SELECT value FROM json_each(?)) AND g.phase='regular'`,
    )
    .get(list);
  const outcomes = db
    .prepare(
      `SELECT sum(json_extract(batting,'$.h')) AS hits,
    sum(json_extract(batting,'$.hr')) AS homeRuns, sum(json_extract(batting,'$.bb')) AS walks,
    sum(json_extract(batting,'$.so')) AS battingStrikeouts,
    sum(json_extract(pitching,'$.so')) AS pitchingStrikeouts, sum(json_extract(pitching,'$.outs')) AS pitchingOuts
    FROM stats_player_totals WHERE phase='regular' AND season_id IN (SELECT value FROM json_each(?))`,
    )
    .get(list);
  const effective: Record<string, { count: number; total: number }> = {};
  for (const row of db
    .prepare('SELECT id,role,player FROM players WHERE retired=0 AND public_known=1')
    .all()) {
    const id = String(row.id);
    const player = projectPlayerSkills(
      db,
      JSON.parse(String(row.player)) as LeagueBatter | LeaguePitcher,
      readReadiness(db, id)?.readiness ?? 0,
    );
    const value =
      row.role === 'pitcher'
        ? pitchingStrength((player as LeaguePitcher).pitchingProfile)
        : (battingValue(player as LeagueBatter) + defenseValue(player as LeagueBatter)) / 2;
    const group = (effective[String(row.role)] ??= { count: 0, total: 0 });
    group.count++;
    group.total += value;
  }
  const moves = db
    .prepare(
      `SELECT reason,count(*) AS count FROM farm_move_receipts
    GROUP BY reason ORDER BY reason`,
    )
    .all();
  const leagueMoves = db
    .prepare(
      `WITH history AS (
    SELECT m.player_id,l.classification AS tier,l.competition_kind AS kind,
      lag(l.classification) OVER(PARTITION BY m.player_id ORDER BY m.started_at,m.id) AS previous
    FROM player_memberships m JOIN teams t ON t.id=m.team_id JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary'
  ) SELECT previous,tier,count(*) AS count FROM history WHERE previous IS NOT NULL AND previous<>tier
    GROUP BY previous,tier ORDER BY previous,tier`,
    )
    .all();
  const managers = db
    .prepare(
      `SELECT sum(retired) AS retired,sum(retirement_pending) AS pending
    FROM manager_time`,
    )
    .get();
  const vacancies = db
    .prepare(
      `SELECT count(*) AS count FROM season_clubs sc LEFT JOIN season_managers a
    ON a.season_id=sc.season_id AND a.team_id=sc.team_id WHERE sc.season_id IN
    (SELECT value FROM json_each(?)) AND a.manager_id IS NULL`,
    )
    .get(list);
  return {
    ages,
    decisions,
    career,
    exposure,
    performance,
    outcomes,
    effective,
    moves,
    leagueMoves,
    managers,
    vacancies,
    terms: compareTerms(db),
  };
}

function compareTerms(db: ReturnType<typeof openLeagueDatabase>) {
  const team = String(
    db
      .prepare(
        `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary' ORDER BY t.id LIMIT 1`,
      )
      .get()!.id,
  );
  const players = db
    .prepare('SELECT id,role FROM players WHERE retired=0 AND public_known=1 ORDER BY id LIMIT 100')
    .all();
  return players
    .map((row) => {
      const snapshot = capturePlayerSnapshot(db, 'time-calibration', String(row.id), team);
      const role = row.role === 'pitcher' ? 'bullpen' : 'bench';
      const seasons = evaluatePlayer(snapshot, { role, classification: 'sun' }).seasons;
      const age = snapshot.base.age ?? 27;
      const ageCap = age >= 35 ? 1 : age >= 30 ? 2 : marketPolicy.maximumTerm;
      return { seasons, ageCap: Math.min(marketPolicy.maximumTerm, ageCap) };
    })
    .reduce<Record<string, number>>((counts, term) => {
      const key = `${term.seasons}/${term.ageCap}`;
      counts[key] = (counts[key] ?? 0) + 1;
      return counts;
    }, {});
}

const seeds = process.argv[2]?.split(',').map(Number) ?? [2025, 4117];
const years = Number(process.argv[3] ?? 2);
if (
  !seeds.length ||
  seeds.some((seed) => !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) ||
  !Number.isInteger(years) ||
  years < 2 ||
  years > 20
)
  throw new Error('Use comma-separated unsigned seeds and 2–20 years.');
const runs = [];
for (const seed of seeds)
  for (const aging of [false, true]) {
    process.stderr.write(`Running seed ${seed}, aging ${aging ? 'on' : 'off'}\n`);
    runs.push(await run(seed, aging, years));
  }
process.stdout.write(
  JSON.stringify(
    {
      policy: 1,
      engine: currentSeasonEngine,
      rules: 'short standalone seasons, one Sun and one Earth league',
      quirks: false,
      note: 'Career lengths and moves are cumulative. Terms compare the value policy with a cap of two at 30 and one at 35.',
      runs,
    },
    null,
    2,
  ) + '\n',
);
