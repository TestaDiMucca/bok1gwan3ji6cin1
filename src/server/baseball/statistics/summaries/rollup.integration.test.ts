import { rollupVisual } from './visual-rollup.ts';
import { visualStatsSchema } from '#server/infrastructure/storage/schema/visual-stats-schema';
import { emptyVisualLine } from './visual-merge.ts';
import { readPlayerVisualStats } from '../public/visual-stats.ts';
import { backfillParkEvidence } from '../public/park-evidence.ts';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type {
  GameBoxScore,
  GameResult,
  NotableGameTracking,
  PlateAppearanceEvent,
} from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import {
  openLeagueDatabase,
  inTransaction,
  applyMigrations,
} from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import {
  repairParkPlayerTeamScope,
  repairPublicStatsSchema,
} from '#server/infrastructure/storage/schema/public-stats-schema';
import { initializeLeague } from '#server/baseball/league/repository';
import { backfill, rollupGame, rollupPitchingMilestones } from './rollup.ts';
import { rollupSituational } from './situational-rollup.ts';
import { participation } from './participation.ts';
import { playerSummary } from './credits.ts';
import { resolvePlay } from '#simulation/rules/play-resolution';
import { createStatsReader } from '#server/baseball/statistics/reader';
import { parseStatsQuery } from '#server/baseball/statistics/query';
import { readTeamForm } from '#server/baseball/league/stats/team-form';
import { recordGame } from '#server/baseball/records/game';
import { readRecordLeaders, resetRecords } from '#server/baseball/records/store';
import {
  backfillRecords,
  recordsPending,
  recordSeasonAwards,
  recordSeasonStats,
} from '#server/baseball/records/season';

function source(db: DatabaseSync, index = 0, legacy = false, countsStats = true) {
  const game = db
    .prepare('SELECT * FROM scheduled_games ORDER BY slate,slot LIMIT 1 OFFSET ?')
    .get(index)!;
  const base = createScorecard(exhibitionFixture, 4).boxScore();
  const batter = exhibitionFixture.away.lineup[0].id;
  const box: GameBoxScore = {
    away: {
      ...base.away,
      hits: 1,
      batting: base.away.batting.map((line) =>
        line.playerId === batter ? { ...line, atBats: 1, hits: 1 } : line,
      ),
      battingOrder: [
        ...base.away.battingOrder!,
        { playerId: 'runner-only', slot: 0, roles: ['PR'] },
      ],
      details: {
        ...base.away.details!,
        batting: {
          [batter]: {
            doubles: 1,
            triples: 0,
            homeRuns: 0,
            totalBases: 2,
            plateAppearances: 1,
            hitByPitch: 0,
            sacrificeFlies: 0,
            sacrificeBunts: 0,
            stolenBases: 0,
            caughtStealing: 0,
          },
        },
      },
      fielding: [],
    },
    home: {
      ...base.home,
      runs: 1,
      pitching: { ...base.home.pitching, outs: 3, pitches: 10 },
      pitchingAppearances: base.home.pitchingAppearances!.map((line) => ({
        ...line,
        outs: 3,
        pitches: 10,
      })),
      fielding: [
        {
          playerId: exhibitionFixture.home.startingPitcher.id,
          position: 'P',
          games: 1,
          starts: 1,
          outs: 3,
          putouts: 0,
          assists: 0,
          errors: 0,
          doublePlays: 0,
        },
      ],
    },
  };
  if (legacy)
    for (const side of ['away', 'home'] as const) {
      delete (box[side] as { details?: unknown }).details;
      delete (box[side] as { pitchingAppearances?: unknown }).pitchingAppearances;
      delete (box[side] as { fielding?: unknown }).fielding;
      delete (box[side] as { battingOrder?: unknown }).battingOrder;
    }
  const result: GameResult = { ...box, plays: [] };
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES(?,?,?,0,'final',1,'home',0,1,1,0,0,0)`,
  ).run(
    game.id,
    JSON.stringify({ fixture: exhibitionFixture, engine: legacy ? 1 : 8 }),
    JSON.stringify({ result }),
  );
  db.prepare(
    `INSERT INTO league_game_results(game_id,completed_at,box_score,home_runs_by_batter,counts_stats) VALUES(?,?,?,'{}',?)`,
  ).run(game.id, index, JSON.stringify(box), Number(countsStats));
  return { id: String(game.id), game, box, batter };
}

function replaceBox(db: DatabaseSync, id: string, box: GameBoxScore) {
  const result: GameResult = { ...box, plays: [] };
  db.prepare('UPDATE league_game_results SET box_score=? WHERE game_id=?').run(
    JSON.stringify(box),
    id,
  );
  const run = db.prepare('SELECT snapshot FROM league_game_runs WHERE game_id=?').get(id)!;
  const snapshot = JSON.parse(String(run.snapshot)) as { result: GameResult };
  snapshot.result = result;
  db.prepare('UPDATE league_game_runs SET snapshot=? WHERE game_id=?').run(
    JSON.stringify(snapshot),
    id,
  );
}

it('stores records from finals once and keeps season and career counts separate', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const player = String(
    db.prepare('SELECT id FROM players WHERE public_known=1 ORDER BY id LIMIT 1').get()!.id,
  );
  const games = [source(db, 0), source(db, 1)];
  for (const { id, box, batter } of games) {
    const away = {
      ...box.away,
      runs: 3,
      hits: 4,
      innings: [3, 0, 0],
      batting: box.away.batting.map((line) =>
        line.playerId === batter
          ? { ...line, playerId: player, hits: 4, atBats: 4, runsBattedIn: 3 }
          : line,
      ),
    };
    replaceBox(db, id, { ...box, away });
    db.prepare('UPDATE league_game_results SET home_runs_by_batter=? WHERE game_id=?').run(
      JSON.stringify({ [player]: 1 }),
      id,
    );
    inTransaction(db, () => {
      rollupGame(db, id);
      expect(recordGame(db, id)).toBe(true);
      expect(recordGame(db, id)).toBe(false);
    });
  }
  expect(readRecordLeaders(db, 'sun', 'regular').some((r) => r.kind === 'hits')).toBe(false);
  const season = String(games[0].game.season_id);
  db.prepare("INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,'[]',?)").run(
    season,
    games[0].game.home_team_id,
  );
  inTransaction(db, () => {
    recordSeasonStats(db, season);
    recordSeasonStats(db, season);
  });
  const records = new Map(readRecordLeaders(db, 'sun', 'regular').map((r) => [r.kind, r]));
  expect(records.get('fourHitGames')?.value).toBe(2);
  expect(records.get('hittingStreak')?.value).toBe(2);
  expect(records.get('reachingStreak')?.value).toBe(2);
  expect(records.get('hits')?.value).toBe(8);
  expect(records.get('gameRuns')?.value).toBe(4);
  expect(records.get('gameInnings')?.value).toBe(3);
  expect(records.get('inningRuns')?.subject.type).toBe('game');
  expect(records.get('inningRuns')?.teamId).toBeDefined();
  expect(records.get('gameRuns')?.teamId).toBeUndefined();
  expect(records.get('hits')?.subject.id).toBe(player);
  expect(readRecordLeaders(db, 'moon', 'regular')).toEqual([]);
  expect(readRecordLeaders(db, 'sun', 'postseason')).toEqual([]);
});

it('counts recorded player awards and rings separately at season completion', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const player = String(
    db.prepare('SELECT id FROM players WHERE public_known=1 ORDER BY id LIMIT 1').get()!.id,
  );
  const seasons = db
    .prepare("SELECT id FROM seasons WHERE classification='sun' ORDER BY id LIMIT 2")
    .all();
  for (const { id } of seasons) {
    for (const category of ['mvp', 'championshipRing'])
      db.prepare(
        `INSERT INTO season_awards(season_id,category,slot,recipient_type,recipient_id,context,evidence)
        VALUES(?,?,?,'player',?,'{}','{}')`,
      ).run(id, category, category, player);
    inTransaction(db, () => {
      recordSeasonAwards(db, String(id));
      recordSeasonAwards(db, String(id));
    });
  }
  const records = new Map(readRecordLeaders(db, 'sun', 'regular').map((r) => [r.kind, r.value]));
  expect(records.get('awards')).toBe(seasons.length);
  expect(records.get('championships')).toBe(seasons.length);
});

it('backfills saved finals and publishes completed seasons in resumable batches', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const game = source(db);
  inTransaction(db, () => rollupGame(db, game.id));
  db.prepare("INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,'[]',?)").run(
    game.game.season_id,
    game.game.home_team_id,
  );
  expect(recordsPending(db)).toBe(true);
  for (let i = 0; i < 20 && recordsPending(db); i++)
    inTransaction(db, () => backfillRecords(db, 1));
  expect(recordsPending(db)).toBe(false);
  const before = readRecordLeaders(db, 'sun', 'regular');
  expect(before.some((r) => r.kind === 'gameInnings')).toBe(false);
  expect(before.some((r) => r.kind === 'teamLosses')).toBe(true);
  inTransaction(db, () => backfillRecords(db, 1));
  expect(readRecordLeaders(db, 'sun', 'regular')).toEqual(before);
  inTransaction(db, () => resetRecords(db));
  expect(readRecordLeaders(db, 'sun', 'regular')).toEqual([]);
  for (let i = 0; i < 20 && recordsPending(db); i++)
    inTransaction(db, () => backfillRecords(db, 1));
  expect(readRecordLeaders(db, 'sun', 'regular')).toEqual(before);
});

it('continues a player record streak after a move to another league in the same tier', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  initializeLeague(db, { seed: 25, preset: 'short', league: 'coastal' });
  const schedule = db.prepare('SELECT season_id FROM scheduled_games ORDER BY slate,slot').all();
  const second = schedule.findIndex((row) => row.season_id !== schedule[0].season_id);
  const player = String(
    db.prepare('SELECT id FROM players WHERE public_known=1 ORDER BY id LIMIT 1').get()!.id,
  );
  for (const index of [0, second]) {
    const { id, box, batter } = source(db, index);
    const away = {
      ...box.away,
      batting: box.away.batting.map((line) =>
        line.playerId === batter ? { ...line, playerId: player } : line,
      ),
    };
    replaceBox(db, id, { ...box, away });
    inTransaction(db, () => {
      rollupGame(db, id);
      recordGame(db, id);
    });
  }
  const streak = readRecordLeaders(db, 'sun', 'regular').find((r) => r.kind === 'hittingStreak');
  expect(streak).toMatchObject({ value: 2, subject: { id: player } });
});

it('credits grand slams only for newly tracked games and rolls them up once', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const current = source(db);
  const older = source(db, 1);
  const exhibition = source(db, 2, false, false);
  const homeBatter = exhibitionFixture.home.lineup[0].id;
  const play = (overrides: Partial<PlateAppearanceEvent> = {}): PlateAppearanceEvent => ({
    inning: 1,
    batting: 'away',
    batterId: current.batter,
    outcome: 'homeRun',
    outsRecorded: 0,
    scoredPlayerIds: [current.batter, 'a', 'b', 'c'],
    pitches: [],
    runners: [],
    defense: [],
    ...overrides,
  });
  const plays = [
    play(),
    play(),
    play({ scoredPlayerIds: [current.batter, 'a', 'b'] }),
    play({ outcome: 'walk' }),
    play({ outcome: 'reachedOnError' }),
    play({ batting: 'home', batterId: homeBatter, scoredPlayerIds: [homeBatter, 'd', 'e', 'f'] }),
  ];
  for (const game of [older, current, exhibition]) {
    replaceBox(db, game.id, game.box);
    db.prepare(
      "UPDATE league_game_runs SET snapshot=json_set(snapshot,'$.result.plays',json(?)) WHERE game_id=?",
    ).run(JSON.stringify(plays), game.id);
    if (game !== older)
      db.prepare(
        "UPDATE league_game_runs SET inputs=json_set(inputs,'$.trackGrandSlams',json('true')) WHERE game_id=?",
      ).run(game.id);
    inTransaction(db, () => expect(rollupGame(db, game.id)).toBe(true));
    if (game === older)
      expect(
        db
          .prepare(
            "SELECT 1 FROM stats_player_totals WHERE json_type(batting,'$.grandSlams') IS NOT NULL",
          )
          .get(),
      ).toBeUndefined();
  }
  inTransaction(db, () => expect(rollupGame(db, current.id)).toBe(false));
  const batting = (team: unknown, player: string) => {
    const row = db
      .prepare('SELECT batting FROM stats_player_totals WHERE team_id=? AND player_id=?')
      .get(String(team), player)!;
    return JSON.parse(String(row.batting)) as Record<string, number>;
  };
  expect(batting(current.game.away_team_id, current.batter).grandSlams).toBe(2);
  expect(batting(current.game.home_team_id, homeBatter).grandSlams).toBe(1);
  expect(
    db
      .prepare("SELECT sum(json_extract(batting,'$.grandSlams')) AS n FROM stats_player_totals")
      .get()?.n,
  ).toBe(3);
});

it('rolls up only recorded participants, direct team counts and positions atomically once', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const { id, game, batter } = source(db);
  expect(() => rollupGame(db, id)).toThrow('transaction');
  expect(() =>
    inTransaction(db, () => {
      rollupGame(db, id);
      throw new Error('rollback');
    }),
  ).toThrow('rollback');
  expect(db.prepare('SELECT * FROM stats_receipts').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM stats_player_totals').all()).toEqual([]);
  expect(readTeamForm(db, String(game.season_id))).toEqual([]);
  inTransaction(db, () => expect(rollupGame(db, id)).toBe(true));
  expect(
    readTeamForm(db, String(game.season_id)).find((f) => f.teamId === game.home_team_id),
  ).toMatchObject({ wins: 1, losses: 0, lastTen: { wins: 1, losses: 0 } });
  const rows = db.prepare('SELECT * FROM stats_player_totals ORDER BY player_id').all();
  expect(rows.map((row) => row.player_id).sort()).toEqual(
    [batter, 'runner-only', exhibitionFixture.home.startingPitcher.id].sort(),
  );
  expect(JSON.parse(String(rows.find((row) => row.player_id === batter)!.batting))).toMatchObject({
    g: 1,
    ab: 1,
    h: 1,
    doubles: 1,
    pa: 1,
  });
  expect(
    db.prepare("SELECT position FROM stats_positions WHERE player_id='runner-only'").all(),
  ).toEqual([{ position: 'PR' }]);
  expect(db.prepare('SELECT position FROM stats_positions WHERE player_id=?').all(batter)).toEqual(
    [],
  );
  expect(
    JSON.parse(
      String(
        rows.find((row) => row.player_id === exhibitionFixture.home.startingPitcher.id)!.batting,
      ),
    ).g,
  ).toBe(0);
  const team = db
    .prepare('SELECT * FROM stats_team_totals WHERE team_id=?')
    .get(game.home_team_id)!;
  expect(JSON.parse(String(team.batting)).r).toBe(1);
  expect(JSON.parse(String(team.pitching))).toMatchObject({ g: 1, w: 1, outs: 3, pitches: 10 });
  inTransaction(db, () => expect(rollupGame(db, id)).toBe(false));
  expect(db.prepare('SELECT * FROM stats_player_totals ORDER BY player_id').all()).toEqual(rows);
});

it('keeps known metric sums and missing counters when modern and legacy sources combine', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const modern = source(db);
  source(db, 1, true);
  const progress = backfill(db, 50);
  expect(progress).toMatchObject({ processed: 2, ready: true });
  const rows = db
    .prepare('SELECT batting,batting_missing FROM stats_player_totals WHERE player_id=?')
    .all(modern.batter);
  const total = rows
    .map((row) => JSON.parse(String(row.batting)))
    .reduce((sum, row) => sum + (row.h ?? 0), 0);
  const knownDoubles = rows
    .map((row) => JSON.parse(String(row.batting)))
    .reduce((sum, row) => sum + (row.doubles ?? 0), 0);
  const missingDoubles = rows
    .map((row) => JSON.parse(String(row.batting_missing)))
    .reduce((sum, row) => sum + (row.doubles ?? 0), 0);
  expect(total).toBe(2);
  expect(knownDoubles).toBe(1);
  expect(missingDoubles).toBe(1);
  expect(backfill(db, 50)).toEqual({ ...progress, processed: 0 });
});

it('bounds backfill, receives non-stat finals without totals, and assigns interleague visitors to their season', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  initializeLeague(db, { seed: 25, preset: 'short', league: 'coastal' });
  const skipped = source(db, 0, false, false);
  const counted = source(db, 1);
  const foreign = db.prepare("SELECT id FROM seasons WHERE league_id='coastal'").get()!;
  db.prepare('UPDATE scheduled_games SET away_season_id=? WHERE id=?').run(foreign.id, counted.id);
  expect(() => backfill(db, 51)).toThrow('between 1 and 50');
  const first = backfill(db, 1);
  expect(first).toMatchObject({ processed: 1, ready: false });
  expect(db.prepare('SELECT game_id FROM stats_receipts').all()).toEqual([{ game_id: skipped.id }]);
  expect(db.prepare('SELECT * FROM stats_team_totals').all()).toEqual([]);
  inTransaction(db, () => expect(backfill(db, 1)).toMatchObject({ processed: 1, ready: true }));
  expect(
    db
      .prepare('SELECT season_id FROM stats_team_totals WHERE team_id=?')
      .get(counted.game.away_team_id)?.season_id,
  ).toBe(foreign.id);
  expect(
    db.prepare('SELECT games FROM stats_team_totals WHERE team_id=?').get(counted.game.home_team_id)
      ?.games,
  ).toBe(1);
});

it('backfills partial legacy metrics without rewriting source games', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const { batter } = source(db, 0, true);
  const saved = db.prepare('SELECT inputs,snapshot FROM league_game_runs').all();
  db.exec(`DELETE FROM stats_receipts; DELETE FROM stats_player_totals;
    DELETE FROM stats_team_totals; DELETE FROM stats_positions;
    UPDATE stats_progress SET ready=0 WHERE singleton=1`);
  expect(db.prepare('SELECT ready FROM stats_progress').get()?.ready).toBe(0);
  expect(db.prepare('SELECT * FROM stats_team_totals').all()).toEqual([]);
  expect(backfill(db)).toMatchObject({ processed: 1, ready: true });
  const row = db
    .prepare('SELECT batting,batting_missing FROM stats_player_totals WHERE player_id=?')
    .get(batter)!;
  expect(JSON.parse(String(row.batting))).toMatchObject({ h: 1, pa: 1 });
  expect(JSON.parse(String(row.batting_missing))).toMatchObject({ doubles: 1, triples: 1 });
  const pitcher = db
    .prepare('SELECT pitching,pitching_missing FROM stats_player_totals WHERE player_id=?')
    .get(exhibitionFixture.home.startingPitcher.id)!;
  expect(JSON.parse(String(pitcher.pitching_missing))).toMatchObject({
    cg: 1,
    sho: 1,
    nh: 1,
    pg: 1,
  });
  expect(JSON.parse(String(pitcher.pitching))).not.toHaveProperty('cg');
  const pitchingStats = createStatsReader(db)(parseStatsQuery({ discipline: 'pitching' }));
  expect(
    pitchingStats.rows.find((row) => row.id === exhibitionFixture.home.startingPitcher.id)?.values,
  ).toMatchObject({ cg: null, sho: null, nh: null, pg: null });
  expect(db.prepare('SELECT inputs,snapshot FROM league_game_runs').all()).toEqual(saved);
});

it('rolls up complete-game shutouts from an eight-inning box and ignores runs charged as unearned', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const { id, box, game } = source(db);
  const starter = box.home.pitchingAppearances![0];
  const home = {
    ...box.home,
    pitching: { ...box.home.pitching, outs: 24 },
    pitchingAppearances: [{ ...starter, outs: 24 }],
  };
  const away = { ...box.away, hits: 0, runs: 0 };
  replaceBox(db, id, { ...box, home, away });
  const tracking: NotableGameTracking = { status: 'complete', fieldersComplete: true, plays: [] };
  inTransaction(db, () => {
    rollupGame(db, id);
    rollupPitchingMilestones(db, id, tracking);
  });
  const pitcher = db
    .prepare('SELECT pitching FROM stats_player_totals WHERE player_id=?')
    .get(starter.playerId)!;
  expect(JSON.parse(String(pitcher.pitching))).toMatchObject({ cg: 1, sho: 1, nh: 0, pg: 0 });
  const team = db
    .prepare('SELECT pitching FROM stats_team_totals WHERE team_id=?')
    .get(game.home_team_id)!;
  expect(JSON.parse(String(team.pitching))).toMatchObject({ cg: 1, sho: 1 });

  const errorGame = source(db, 1);
  const errorStarter = errorGame.box.home.pitchingAppearances![0];
  const unearnedRun = {
    ...errorGame.box.home,
    runs: 0,
    pitching: { ...errorGame.box.home.pitching, outs: 27, runs: 1 },
    pitchingAppearances: [
      {
        ...errorStarter,
        outs: 27,
        runs: 1,
        details: { ...errorStarter.details, earnedRuns: 0 },
      },
    ],
  };
  const errorOpponent = { ...errorGame.box.away, runs: 1, hits: 0 };
  replaceBox(db, errorGame.id, {
    ...errorGame.box,
    home: unearnedRun,
    away: errorOpponent,
  });
  const errorTracking: NotableGameTracking = {
    status: 'complete',
    fieldersComplete: true,
    plays: [
      {
        kind: 'noHitter',
        side: 'home',
        teamId: String(errorGame.game.home_team_id),
        sequence: 30,
        inning: 9,
        playerId: errorStarter.playerId,
      },
    ],
  };
  inTransaction(db, () => {
    rollupGame(db, errorGame.id);
    rollupPitchingMilestones(db, errorGame.id, errorTracking);
  });
  const errorStats = db
    .prepare('SELECT pitching FROM stats_player_totals WHERE player_id=? AND team_id=?')
    .get(errorStarter.playerId, errorGame.game.home_team_id)!;
  expect(JSON.parse(String(errorStats.pitching))).toMatchObject({ cg: 1, sho: 0, nh: 1 });
});

it('uses frozen regulation innings for no-hit rollups without saved play tracking', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  for (const [index, outs, expected] of [
    [0, 21, 1],
    [1, 18, 0],
  ] as const) {
    const { id, box, game } = source(db, index);
    const starter = box.home.pitchingAppearances![0];
    const home = {
      ...box.home,
      pitching: { ...box.home.pitching, outs },
      pitchingAppearances: [{ ...starter, outs }],
    };
    const away = {
      ...box.away,
      hits: 0,
      batting: box.away.batting.map((line) => ({ ...line, hits: 0 })),
      details: {
        ...box.away.details!,
        batting: {
          [box.away.batting[0].playerId]: {
            ...box.away.details!.batting[box.away.batting[0].playerId],
            doubles: 0,
            totalBases: 0,
          },
        },
      },
    };
    replaceBox(db, id, { ...box, home, away });
    const run = db.prepare('SELECT inputs FROM league_game_runs WHERE game_id=?').get(id)!;
    const inputs = JSON.parse(String(run.inputs));
    inputs.fixture.rules.regulationInnings = 7;
    db.prepare('UPDATE league_game_runs SET inputs=? WHERE game_id=?').run(
      JSON.stringify(inputs),
      id,
    );
    inTransaction(db, () => {
      rollupGame(db, id);
      rollupPitchingMilestones(db, id);
    });
    const pitcher = db
      .prepare('SELECT pitching FROM stats_player_totals WHERE player_id=? AND team_id=?')
      .get(starter.playerId, game.home_team_id)!;
    expect(JSON.parse(String(pitcher.pitching)).nh).toBe(expected);
  }
});

it('credits an individual no-hitter in a loss and gives no combined-staff credit', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const first = source(db);
  const pitcher = first.box.home.pitchingAppearances![0].playerId;
  const noHit = {
    ...first.box.home,
    runs: 0,
    pitching: { ...first.box.home.pitching, outs: 27 },
    pitchingAppearances: [{ ...first.box.home.pitchingAppearances![0], outs: 27 }],
  };
  const loss = { ...first.box.away, runs: 1, hits: 0 };
  replaceBox(db, first.id, { ...first.box, home: noHit, away: loss });
  const noHitTracking: NotableGameTracking = {
    status: 'complete',
    fieldersComplete: true,
    plays: [
      {
        kind: 'noHitter',
        side: 'home',
        teamId: String(first.game.home_team_id),
        sequence: 30,
        inning: 9,
        playerId: pitcher,
      },
    ],
  };
  inTransaction(db, () => {
    rollupGame(db, first.id);
    rollupPitchingMilestones(db, first.id, noHitTracking);
  });
  const row = db
    .prepare('SELECT pitching FROM stats_player_totals WHERE player_id=? AND team_id=?')
    .get(pitcher, first.game.home_team_id)!;
  expect(JSON.parse(String(row.pitching))).toMatchObject({ cg: 1, sho: 0, nh: 1, pg: 0 });

  const combined = source(db, 1);
  const starter = combined.box.home.pitchingAppearances![0];
  const relief = {
    ...starter,
    playerId: 'reliever',
    started: false,
    outs: 9,
    pitches: 0,
    hits: 0,
    runs: 0,
    walks: 0,
    strikeouts: 0,
  };
  const staff = {
    ...combined.box.home,
    pitching: { ...combined.box.home.pitching, outs: 27 },
    pitchingAppearances: [{ ...starter, outs: 18 }, relief],
  };
  const scoreless = { ...combined.box.away, hits: 0, runs: 0 };
  replaceBox(db, combined.id, { ...combined.box, home: staff, away: scoreless });
  const combinedTracking: NotableGameTracking = {
    status: 'complete',
    fieldersComplete: true,
    plays: [
      {
        kind: 'noHitter',
        side: 'home',
        teamId: String(combined.game.home_team_id),
        sequence: 30,
        inning: 9,
        pitcherIds: [starter.playerId, relief.playerId],
      },
    ],
  };
  inTransaction(db, () => {
    rollupGame(db, combined.id);
    rollupPitchingMilestones(db, combined.id, combinedTracking);
  });
  for (const id of [starter.playerId, relief.playerId]) {
    const stats = db
      .prepare('SELECT pitching FROM stats_player_totals WHERE player_id=? AND team_id=?')
      .get(id, combined.game.home_team_id)!;
    expect(JSON.parse(String(stats.pitching))).toMatchObject({ cg: 0, sho: 0, nh: 0, pg: 0 });
  }
  const teamStats = db
    .prepare('SELECT pitching FROM stats_team_totals WHERE team_id=?')
    .get(combined.game.home_team_id)!;
  expect(JSON.parse(String(teamStats.pitching))).toMatchObject({ cg: 0, sho: 1, nh: 1, pg: 0 });
});

it('retains a pitcher with only a recorded no-pitch walk and excludes an unused zero line', () => {
  const score = createScorecard(exhibitionFixture, 4);
  const pitcher = exhibitionFixture.home.startingPitcher.id;
  expect(
    participation(score.boxScore().home, exhibitionFixture.home, undefined, 'home', 9, []).has(
      pitcher,
    ),
  ).toBe(false);
  const batter = exhibitionFixture.away.lineup[0].id;
  const before = [null, null, null] as const;
  const resolved = resolvePlay('walk', { batterId: batter, bases: before });
  score.record(
    {
      inning: 1,
      batting: 'away',
      batterId: batter,
      outcome: 'walk',
      intentionalWalk: true,
      outsRecorded: 0,
      scoredPlayerIds: [],
      pitches: [],
      runners: [],
      defense: [],
    },
    {
      basesBefore: before,
      basesAfter: resolved.bases,
      outsBefore: 0,
      reconstruct: () => resolved,
    },
    pitcher,
  );
  const box = score.boxScore().home;
  expect(participation(box, exhibitionFixture.home, undefined, 'home', 9, []).get(pitcher)).toEqual(
    new Set(['P']),
  );
  expect(
    playerSummary(box, pitcher, { engine: 9, homers: {}, opponentHomers: 0, starter: pitcher })
      .pitching,
  ).toMatchObject({ g: 1, outs: 0, pitches: 0, bb: 1, bf: 1 });
  expect(
    participation(
      { ...box, pitchingAppearances: undefined },
      exhibitionFixture.home,
      undefined,
      'home',
      9,
      [],
    ).get(pitcher),
  ).toEqual(new Set(['P']));
});

it('adds situational summaries once and rolls back the receipt with the transaction', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const { id, batter } = source(db);
  const totals = {
    away: { batting: { [batter]: { lob: 3, rispHits: 1, rispAb: 2, ph: 1 } }, pitching: {} },
    home: { batting: {}, pitching: { [exhibitionFixture.home.startingPitcher.id]: { gf: 0 } } },
  };
  inTransaction(db, () => rollupGame(db, id));
  expect(() =>
    inTransaction(db, () => {
      rollupSituational(db, id, totals);
      throw new Error('rollback');
    }),
  ).toThrow('rollback');
  expect(db.prepare('SELECT * FROM stats_situational_receipts').all()).toEqual([]);
  inTransaction(db, () => {
    expect(rollupSituational(db, id, totals)).toBe(true);
    expect(rollupSituational(db, id, totals)).toBe(false);
  });
  const row = db.prepare('SELECT batting FROM stats_player_totals WHERE player_id=?').get(batter)!;
  expect(JSON.parse(String(row.batting))).toMatchObject({ lob: 3, rispHits: 1, rispAb: 2, ph: 1 });
});

it('backfills games finished for a reliever whose only recorded action was a balk', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const { id, box } = source(db);
  const starter = box.home.pitchingAppearances![0];
  const reliever = {
    ...starter,
    playerId: 'balk-reliever',
    started: false,
    pitches: 0,
    outs: 0,
    details: { ...starter.details, balks: 1 },
  };
  const updated = { ...box, home: { ...box.home, pitchingAppearances: [starter, reliever] } };
  db.prepare('UPDATE league_game_results SET box_score=? WHERE game_id=?').run(
    JSON.stringify(updated),
    id,
  );
  inTransaction(db, () => {
    rollupGame(db, id);
    rollupSituational(db, id);
  });
  const row = db
    .prepare('SELECT pitching FROM stats_player_totals WHERE player_id=?')
    .get('balk-reliever')!;
  expect(JSON.parse(String(row.pitching))).toMatchObject({ gf: 1 });
});

it('records frozen park evidence once and rebuilds it in bounded batches', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const game = source(db);
  const park = { id: 'frozen-park', revision: 7 };
  db.prepare(
    "UPDATE league_game_runs SET inputs=json_set(inputs,'$.fixture.parkContext',json(?)) WHERE game_id=?",
  ).run(JSON.stringify(park), game.id);
  inTransaction(db, () => {
    rollupGame(db, game.id);
    expect(rollupGame(db, game.id)).toBe(false);
  });
  expect(
    db.prepare('SELECT park_id,revision FROM park_stats_receipts WHERE game_id=?').get(game.id),
  ).toMatchObject({ park_id: 'frozen-park', revision: 7 });
  const before = db.prepare('SELECT * FROM park_team_stats ORDER BY season_id,team_id').all();
  expect(before.length).toBe(2);
  db.exec(
    'DELETE FROM park_team_stats; DELETE FROM park_player_stats; DELETE FROM public_role_stats; DELETE FROM park_stats_receipts;',
  );
  backfill(db, 1);
  expect(db.prepare('SELECT * FROM park_team_stats ORDER BY season_id,team_id').all()).toEqual(
    before,
  );
});

it('marks results without a frozen fixture as unknown during park backfill', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const game = source(db);
  db.prepare('UPDATE league_game_runs SET inputs=? WHERE game_id=?').run('{"engine":8}', game.id);
  inTransaction(db, () => backfillParkEvidence(db, 1));
  expect(
    db.prepare('SELECT park_id,revision FROM park_stats_receipts WHERE game_id=?').get(game.id),
  ).toMatchObject({ park_id: null, revision: null });
  expect(db.prepare('SELECT count(*) AS n FROM park_team_stats').get()?.n).toBe(0);
});

it('repairs an already-versioned public stats schema and rebuilds only derived evidence', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const game = source(db);
  db.prepare(
    "UPDATE league_game_runs SET inputs=json_set(inputs,'$.fixture.parkContext',json(?)) WHERE game_id=?",
  ).run(JSON.stringify({ id: 'frozen-park', revision: 7 }), game.id);
  inTransaction(db, () => rollupGame(db, game.id));
  const before = db.prepare('SELECT * FROM park_team_stats ORDER BY season_id,team_id').all();
  db.exec(`DROP TABLE public_field_coverage; DROP TABLE public_role_stats; DROP TABLE park_pitcher_stats;
    PRAGMA user_version=${migrations.indexOf(repairPublicStatsSchema)};`);
  applyMigrations(db);
  expect(
    db.prepare('SELECT count(*) AS n FROM league_game_results WHERE game_id=?').get(game.id)?.n,
  ).toBe(1);
  expect(db.prepare('SELECT count(*) AS n FROM park_stats_receipts').get()?.n).toBe(0);
  inTransaction(db, () => backfillParkEvidence(db, 1));
  expect(db.prepare('SELECT * FROM park_team_stats ORDER BY season_id,team_id').all()).toEqual(
    before,
  );
  expect(db.prepare('SELECT count(*) AS n FROM park_pitcher_stats').get()?.n).toBeGreaterThan(0);
  applyMigrations(db);
  expect(db.prepare('SELECT count(*) AS n FROM park_stats_receipts').get()?.n).toBe(1);
});

it('rebuilds legacy park player splits with a club key before backfill', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 24, preset: 'short' });
  const game = source(db);
  db.prepare(
    "UPDATE league_game_runs SET inputs=json_set(inputs,'$.fixture.parkContext',json(?)) WHERE game_id=?",
  ).run(JSON.stringify({ id: 'frozen-park', revision: 7 }), game.id);
  inTransaction(db, () => rollupGame(db, game.id));
  const before = db.prepare('SELECT * FROM park_player_stats ORDER BY team_id,player_id').all();
  expect(before.length).toBeGreaterThan(0);
  db.exec(`ALTER TABLE park_player_stats RENAME TO old_park_player_stats;
    CREATE TABLE park_player_stats (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      park_id TEXT NOT NULL, revision INTEGER NOT NULL, player_id TEXT NOT NULL,
      batting TEXT NOT NULL, missing TEXT NOT NULL,
      PRIMARY KEY(season_id,park_id,revision,player_id)
    ) STRICT;
    INSERT INTO park_player_stats SELECT season_id,park_id,revision,player_id,batting,missing
      FROM old_park_player_stats;
    DROP TABLE old_park_player_stats;
    PRAGMA user_version=${migrations.indexOf(repairParkPlayerTeamScope)};`);
  applyMigrations(db);
  expect(
    db.prepare('SELECT count(*) AS n FROM league_game_results WHERE game_id=?').get(game.id)?.n,
  ).toBe(1);
  expect(db.prepare('SELECT count(*) AS n FROM park_stats_receipts').get()?.n).toBe(0);
  inTransaction(db, () => backfillParkEvidence(db, 1));
  expect(db.prepare('SELECT * FROM park_player_stats ORDER BY team_id,player_id').all()).toEqual(
    before,
  );
  applyMigrations(db);
  expect(db.prepare('SELECT count(*) AS n FROM park_stats_receipts').get()?.n).toBe(1);
});

it('stores visual evidence once for a final and rejects hidden player reads', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const { id, game } = source(db);
  const player = String(
    db.prepare('SELECT id FROM players WHERE public_known=1 LIMIT 1').get()!.id,
  );
  const line = emptyVisualLine();
  line.pitches.fastball = { count: 2, velocityCount: 2, velocitySum: 184, intentional: 0 };
  const evidence = { away: { [player]: line }, home: {} };
  inTransaction(db, () => {
    rollupVisual(db, id, evidence);
    rollupVisual(db, id, evidence);
  });
  const rows = db
    .prepare('SELECT line FROM visual_player_stats WHERE season_id=?')
    .all(String(game.away_season_id ?? game.season_id));
  expect(rows).toHaveLength(1);
  expect(JSON.parse(String(rows[0].line)).pitches.fastball.count).toBe(2);
  expect(readPlayerVisualStats(db, player)?.scopes[0].line.pitches.fastball?.count).toBe(2);
  expect(readPlayerVisualStats(db, 'not-public')).toBeNull();
});

it('assigns shared-game visual evidence to each club season', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  initializeLeague(db, { seed: 81, preset: 'short', league: 'coastal' });
  const { id, game } = source(db);
  const other = db
    .prepare(
      `SELECT s.id,c.team_id FROM seasons s JOIN leagues l ON l.id=s.league_id
     JOIN season_clubs c ON c.season_id=s.id
     WHERE s.id<>? AND l.competition_kind='ordinary' AND c.team_id<>?
     ORDER BY s.id,c.team_id LIMIT 1`,
    )
    .get(game.season_id, game.home_team_id)!;
  db.prepare(
    'UPDATE scheduled_games SET away_season_id=?,away_team_id=?,away_slot=1 WHERE id=?',
  ).run(other.id, other.team_id, id);
  const line = emptyVisualLine();
  line.hits.single = { count: 1, bins: { '9:5': 1 } };
  inTransaction(db, () =>
    rollupVisual(db, id, { away: { hitter: line }, home: { pitcher: line } }),
  );
  expect(
    db.prepare('SELECT season_id,team_id FROM visual_player_stats ORDER BY player_id').all(),
  ).toEqual([
    { season_id: other.id, team_id: other.team_id },
    { season_id: game.season_id, team_id: game.home_team_id },
  ]);
  db.prepare('DELETE FROM league_game_results WHERE game_id=?').run(id);
  expect(
    db.prepare('SELECT count(*) AS n FROM visual_stats_receipts WHERE game_id=?').get(id)?.n,
  ).toBe(0);
});

it('upgrades a world without visual tables while preserving game results', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const { id } = source(db);
  db.exec(`DROP TABLE visual_stats_receipts; DROP TABLE visual_player_stats;
    PRAGMA user_version=${migrations.indexOf(visualStatsSchema)};`);
  applyMigrations(db);
  expect(db.prepare('SELECT 1 FROM league_game_results WHERE game_id=?').get(id)).toBeDefined();
  expect(db.prepare('SELECT count(*) AS n FROM visual_player_stats').get()?.n).toBe(0);
  expect(db.prepare('SELECT count(*) AS n FROM visual_stats_receipts').get()?.n).toBe(0);
});

it('combines visual evidence and hit totals across a traded player’s club stints', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const player = String(
    db.prepare('SELECT id FROM players WHERE public_known=1 LIMIT 1').get()!.id,
  );
  const teams = db
    .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY team_id LIMIT 2')
    .all('continental-1');
  for (const { team_id: team } of teams) {
    const line = emptyVisualLine();
    line.hits.single = { count: 1, bins: { '9:5': 1 } };
    db.prepare("INSERT INTO visual_player_stats VALUES(?,'regular',?,?,1,?)").run(
      'continental-1',
      team,
      player,
      JSON.stringify(line),
    );
    db.prepare("INSERT INTO stats_player_totals VALUES(?,'regular',?,?,?,'{}','{}','{}')").run(
      'continental-1',
      team,
      player,
      JSON.stringify({ h: 1, doubles: 0, triples: 0, hr: 0 }),
    );
  }
  const scopes = readPlayerVisualStats(db, player)!.scopes;
  expect(scopes).toHaveLength(1);
  expect(scopes[0].line.hits.single).toEqual({ count: 2, bins: { '9:5': 2 } });
  expect(scopes[0].totalHits.single).toBe(2);
});
