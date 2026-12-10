import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { GameBoxScore, GameResult } from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import { openLeagueDatabase, inTransaction, applyMigrations } from '#server/storage/database';
import { migrations } from '#server/storage/migrations';
import { initializeLeague } from '#server/league/repository';
import { backfill, rollupGame } from './rollup.ts';
import { rollupSituational } from './situational-rollup.ts';
import { participation } from './participation.ts';
import { playerSummary } from './credits.ts';
import { resolvePlay } from '#simulation/rules/play-resolution';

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
  inTransaction(db, () => expect(rollupGame(db, id)).toBe(true));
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

it('adds empty summaries to an existing history without rewriting sources, then backfills partial legacy metrics', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, -1));
  initializeLeague(db, { seed: 24, preset: 'short' });
  const { batter } = source(db, 0, true);
  const saved = db.prepare('SELECT inputs,snapshot FROM league_game_runs').all();
  applyMigrations(db);
  expect(db.prepare('SELECT ready FROM stats_progress').get()?.ready).toBe(0);
  expect(db.prepare('SELECT * FROM stats_team_totals').all()).toEqual([]);
  expect(backfill(db)).toMatchObject({ processed: 1, ready: true });
  const row = db
    .prepare('SELECT batting,batting_missing FROM stats_player_totals WHERE player_id=?')
    .get(batter)!;
  expect(JSON.parse(String(row.batting))).toMatchObject({ h: 1, pa: 1 });
  expect(JSON.parse(String(row.batting_missing))).toMatchObject({ doubles: 1, triples: 1 });
  expect(db.prepare('SELECT inputs,snapshot FROM league_game_runs').all()).toEqual(saved);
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
    away: { batting: { [batter]: { lob: 3, rispHits: 1, rispAb: 2 } }, pitching: {} },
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
  expect(JSON.parse(String(row.batting))).toMatchObject({ lob: 3, rispHits: 1, rispAb: 2 });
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
