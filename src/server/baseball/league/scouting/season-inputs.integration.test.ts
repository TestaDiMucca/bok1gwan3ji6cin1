import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import type { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { initializeInterleague, readSeason, readTeamRoster } from '#server/baseball/league/repository';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import type { TeamBoxScore } from '#models/game-result';
import { seasonScoutingInputs } from './season-inputs.ts';
import {
  finishScoutingJob,
  queueScouting,
  readScoutingReport,
  rollupScouting,
} from './repository.ts';
import { evaluateScouting } from './valuation.ts';
import { resetCurrentSeasons } from '#server/application/management/world/world-maintenance';

function box(playerId: string): TeamBoxScore {
  return {
    runs: 1,
    hits: 2,
    errors: 0,
    innings: [1],
    fairContacts: 4,
    groundBalls: 1,
    batting: [{ playerId, atBats: 4, hits: 2, runs: 1, runsBattedIn: 1, walks: 1, strikeouts: 0 }],
    pitching: { outs: 27, hits: 2, runs: 1, walks: 1, strikeouts: 2, pitches: 100 },
    pitchingAppearances: [],
    fielding: [
      {
        playerId,
        position: 'SS',
        games: 1,
        starts: 1,
        outs: 27,
        putouts: 3,
        assists: 2,
        errors: 0,
        doublePlays: 0,
      },
    ],
    details: {
      batting: {
        [playerId]: {
          doubles: 0,
          triples: 0,
          homeRuns: 1,
          totalBases: 5,
          plateAppearances: 5,
          hitByPitch: 0,
          sacrificeFlies: 0,
          sacrificeBunts: 0,
          stolenBases: 0,
          caughtStealing: 0,
          groundedIntoDoublePlay: 0,
        },
      },
      pitching: {
        strikes: 60,
        battersFaced: 30,
        homeRunsAllowed: 1,
        groundOuts: 5,
        airOuts: 2,
        hitBatters: 0,
      },
    },
  };
}

function saveSharedGame(db: DatabaseSync, id: string) {
  const game = db.prepare('SELECT * FROM scheduled_games WHERE id=?').get(id)!;
  const input = leagueGameInputs({
    away: { roster: readTeamRoster(db, String(game.away_team_id))!, gameNumber: 1 },
    home: { roster: readTeamRoster(db, String(game.home_team_id))!, gameNumber: 1 },
    rules: JSON.parse(readSeason(db)!.rules),
    seed: 42,
    phase: 'regular',
    tuningProfile: 'standard-v8',
    engine: 7,
  });
  const away = input.fixture.away.lineup[0].id,
    home = input.fixture.home.lineup[0].id;
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,
    away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES (?,?,'{}',0,'final',9,'home',1,1,2,2,0,0)`,
  ).run(id, JSON.stringify({ ...input, engine: 7 }));
  db.prepare(
    `INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter)
    VALUES (?,1,?,?)`,
  ).run(
    id,
    JSON.stringify({ away: box(away), home: box(home) }),
    JSON.stringify({ [away]: 1, [home]: 1 }),
  );
  return {
    away,
    home,
    awaySeason: String(game.away_season_id),
    homeSeason: String(game.season_id),
  };
}

it('recovers a frozen scouting boundary after commit without using changed player facts', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 82, preset: 'full' });
  const id = String(
    db.prepare('SELECT id FROM scheduled_games WHERE away_season_id IS NOT NULL LIMIT 1').get()!.id,
  );
  const game = saveSharedGame(db, id);
  db.exec("UPDATE seasons SET scheduling_mode='monthly',calendar_time_zone='UTC'");
  db.prepare('UPDATE scheduled_games SET scheduled_at=1000 WHERE id=?').run(id);
  const expected = [game.awaySeason, game.homeSeason].map((season) => ({
    season,
    evaluations: evaluateScouting(seasonScoutingInputs(db, season)),
  }));
  inTransaction(db, () => queueScouting(db, id));
  expect(db.prepare('SELECT count(*) AS n FROM scouting_jobs').get()?.n).toBe(2);
  expect(db.prepare('SELECT count(*) AS n FROM scouting_refreshes').get()?.n).toBe(0);
  db.prepare("UPDATE players SET player=json_set(player,'$.traits.speed',-1) WHERE id=?").run(
    game.away,
  );
  while (finishScoutingJob(db)) {
    /* Drain the two frozen league reports. */
  }
  for (const { season, evaluations } of expected) {
    const reports = new Map(
      db
        .prepare(
          `SELECT player_id,public_report,private_evaluation
      FROM scouting_evaluations WHERE season_id=?`,
        )
        .all(season)
        .map((row) => [String(row.player_id), row]),
    );
    expect(reports.size).toBe(evaluations.length);
    for (const evaluation of evaluations) {
      const report = reports.get(evaluation.playerId)!;
      expect(JSON.parse(String(report.public_report))).toMatchObject(evaluation.public);
      expect(JSON.parse(String(report.private_evaluation))).toEqual(
        JSON.parse(JSON.stringify(evaluation.private)),
      );
    }
  }
  expect(finishScoutingJob(db)).toBe(false);
});

it('credits each interleague side once, preserves transferred players, and excludes postseason and non-stat games', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 81, preset: 'full' });
  const id = String(
    db.prepare('SELECT id FROM scheduled_games WHERE away_season_id IS NOT NULL LIMIT 1').get()!.id,
  );
  const game = saveSharedGame(db, id);
  const before = seasonScoutingInputs(db, game.awaySeason);
  expect(before.find(({ playerId }) => playerId === game.away)?.totals.batting).toMatchObject({
    plateAppearances: 5,
    homeRuns: 1,
    hits: 2,
  });
  expect(before.find(({ playerId }) => playerId === game.home)?.totals.batting).toBeUndefined();
  expect(
    seasonScoutingInputs(db, game.homeSeason).find(({ playerId }) => playerId === game.home)?.totals
      .batting?.plateAppearances,
  ).toBe(5);
  const neverPlayed = before.find(({ totals }) => !totals.batting && !totals.pitching)!;
  expect(neverPlayed.totals.fieldingAvailability).toBe('recorded');
  // Moving clubs must not erase or duplicate season credits, or use frozen temporary traits.
  const team = db
    .prepare(
      `SELECT sc.team_id FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id
    WHERE s.id=? AND sc.team_id<>(SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL) LIMIT 1`,
    )
    .get(game.awaySeason, game.away)!;
  db.prepare(
    'UPDATE player_memberships SET team_id=?,slot=100 WHERE player_id=? AND ended_at IS NULL',
  ).run(team.team_id, game.away);
  db.prepare("UPDATE players SET player=json_set(player,'$.traits.strength',-0.9) WHERE id=?").run(
    game.away,
  );
  const transferred = seasonScoutingInputs(db, game.awaySeason).filter(
    ({ playerId }) => playerId === game.away,
  );
  expect(transferred).toHaveLength(1);
  expect(transferred[0].totals.batting?.plateAppearances).toBe(5);
  expect(transferred[0].traits?.strength).toBe(-0.9);
  db.prepare("UPDATE scheduled_games SET phase='postseason' WHERE id=?").run(id);
  expect(
    seasonScoutingInputs(db, game.awaySeason).find(({ playerId }) => playerId === game.away)?.totals
      .batting,
  ).toBeNull();
  db.prepare("UPDATE scheduled_games SET phase='regular' WHERE id=?").run(id);
  db.prepare('UPDATE league_game_results SET counts_stats=0 WHERE game_id=?').run(id);
  expect(
    seasonScoutingInputs(db, game.awaySeason).find(({ playerId }) => playerId === game.away)?.totals
      .batting,
  ).toBeNull();
});

it('rebuilds scouting for both sides of a shared game after a season reset', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 81, preset: 'full' });
  const id = String(
    db.prepare('SELECT id FROM scheduled_games WHERE away_season_id IS NOT NULL LIMIT 1').get()!.id,
  );
  db.exec("UPDATE seasons SET scheduling_mode='monthly',calendar_time_zone='UTC'");
  db.prepare('UPDATE scheduled_games SET scheduled_at=?').run(Date.parse('2026-12-10T18:00:00Z'));
  db.prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?').run(
    Date.parse('2026-12-08T18:00:00Z'),
    id,
  );
  const game = saveSharedGame(db, id);
  const league = (season: string) =>
    String(db.prepare('SELECT league_id FROM seasons WHERE id=?').get(season)!.league_id);
  const homeLeague = league(game.homeSeason);
  const awayLeague = league(game.awaySeason);
  expect(inTransaction(db, () => rollupScouting(db, id))).toBe(true);
  const reports = [
    readScoutingReport(db, homeLeague, game.home),
    readScoutingReport(db, awayLeague, game.away),
  ];
  expect(reports.every(Boolean)).toBe(true);
  expect(new Set(reports.map((report) => report?.seasonId))).toEqual(
    new Set([game.homeSeason, game.awaySeason]),
  );
  resetCurrentSeasons(db, 100);
  expect(db.prepare('SELECT count(*) AS n FROM scouting_refreshes').get()?.n).toBe(0);
  saveSharedGame(db, id);
  expect(inTransaction(db, () => rollupScouting(db, id))).toBe(true);
  expect([
    readScoutingReport(db, homeLeague, game.home),
    readScoutingReport(db, awayLeague, game.away),
  ]).toEqual(reports);
});

it('isolates failed scouting jobs and records superseded periods', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 83, preset: 'full' });
  const id = String(
    db.prepare('SELECT id FROM scheduled_games WHERE away_season_id IS NOT NULL LIMIT 1').get()!.id,
  );
  saveSharedGame(db, id);
  db.exec("UPDATE seasons SET scheduling_mode='monthly',calendar_time_zone='UTC'");
  db.prepare('UPDATE scheduled_games SET scheduled_at=1000 WHERE id=?').run(id);
  inTransaction(db, () => queueScouting(db, id));
  const jobs = db.prepare('SELECT * FROM scouting_jobs ORDER BY id').all();
  expect(jobs).toHaveLength(2);
  db.prepare("UPDATE scouting_jobs SET inputs='{}' WHERE id=?").run(jobs[0].id);
  expect(() => finishScoutingJob(db, 100)).toThrow();
  expect(finishScoutingJob(db, 100)).toBe(true);
  expect(finishScoutingJob(db, 100)).toBe(false);
  db.prepare('UPDATE scouting_jobs SET inputs=? WHERE id=?').run(jobs[0].inputs, jobs[0].id);
  expect(finishScoutingJob(db, 1100)).toBe(true);
  const original = jobs[0];
  db.prepare(
    `INSERT INTO scouting_jobs(season_id,league_id,period,games,updated_at,inputs)
    VALUES(?,?,'superseded',0,0,?)`,
  ).run(original.season_id, original.league_id, original.inputs);
  expect(finishScoutingJob(db, 1100)).toBe(true);
  expect(
    db
      .prepare("SELECT 1 FROM scouting_refreshes WHERE season_id=? AND period='superseded'")
      .get(original.season_id),
  ).toBeDefined();
});

it('finishes a committed scouting job when the world writer restarts', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'scouting-restart-'));
  let db = openLeagueDatabase(directory);
  let writer: ReturnType<typeof createWriteQueue> | undefined;
  try {
    initializeInterleague(db, { seed: 84, preset: 'full' });
    const id = String(
      db.prepare('SELECT id FROM scheduled_games WHERE away_season_id IS NOT NULL LIMIT 1').get()!
        .id,
    );
    saveSharedGame(db, id);
    db.exec("UPDATE seasons SET scheduling_mode='monthly',calendar_time_zone='UTC'");
    db.prepare('UPDATE scheduled_games SET scheduled_at=1000 WHERE id=?').run(id);
    inTransaction(db, () => queueScouting(db, id));
    expect(db.prepare('SELECT count(*) AS n FROM scouting_jobs').get()?.n).toBe(2);
    db.close();
    db = openLeagueDatabase(directory);
    writer = createWriteQueue(join(directory, 'world.sqlite'));
    await vi.waitFor(
      () => expect(db.prepare('SELECT count(*) AS n FROM scouting_jobs').get()?.n).toBe(0),
      { timeout: 5000 },
    );
    expect(db.prepare('SELECT count(*) AS n FROM scouting_refreshes').get()?.n).toBe(2);
    expect(db.prepare('SELECT count(*) AS n FROM scouting_evaluations').get()?.n).toBeGreaterThan(
      0,
    );
  } finally {
    await writer?.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
