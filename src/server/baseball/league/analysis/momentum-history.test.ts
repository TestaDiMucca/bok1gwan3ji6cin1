import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { GameForfeit, TeamBoxScore } from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import { freezeMomentum, gameMomentum, readPlayerMomentum } from './momentum-history.ts';

const original = createScorecard(exhibitionFixture, 3).boxScore();
const player = exhibitionFixture.away.lineup[0].id;
const arm = exhibitionFixture.away.startingPitcher.id;
const blank = (team: TeamBoxScore): TeamBoxScore => ({
  ...team,
  batting: [],
  battingOrder: [],
  fielding: [],
  pitchingAppearances: [],
  pitching: { ...team.pitching, pitches: 90, outs: 27 },
  innings: [0],
});
const line = (id: string, hits: number) => ({
  playerId: id,
  hits,
  atBats: 4,
  runs: 0,
  runsBattedIn: 0,
  walks: 0,
  strikeouts: 0,
});
const appearance = (id: string) => ({
  playerId: id,
  started: true,
  outs: 27,
  hits: 3,
  runs: 0,
  walks: 0,
  strikeouts: 5,
  pitches: 90,
  details: { strikes: 60, battersFaced: 30, homeRunsAllowed: 0, groundOuts: 9, airOuts: 9 },
});
const home = blank(original.home);
const away = {
  ...blank(original.away),
  runs: 1,
  batting: [line(player, 1), line(arm, 1)],
  pitching: { ...blank(original.away).pitching, hits: 3, strikeouts: 5 },
  pitchingAppearances: [appearance(arm)],
};

it('freezes new history and clears any stale value for players without evidence', () => {
  const first = { ...exhibitionFixture.away.lineup[0], momentum: { gameId: 'stale' } };
  const second = exhibitionFixture.away.lineup[1];
  const frozen = freezeMomentum([first, second], {
    [second.id]: { gameId: 'prior', battingHit: true },
  });
  expect(frozen[0].momentum).toBeUndefined();
  expect(frozen[1].momentum).toEqual({ gameId: 'prior', battingHit: true });
  expect(first.momentum.gameId).toBe('stale');
});

it('uses independent hit and individual complete-game shutout facts from one appearance', () => {
  const data = gameMomentum('g1', away, home);
  expect(data[player]).toEqual({ gameId: 'g1', battingHit: true, pitchingShutout: false });
  expect(data[arm]).toEqual({ gameId: 'g1', battingHit: true, pitchingShutout: true });
  const combined = {
    ...away,
    pitchingAppearances: [
      { ...appearance(arm), outs: 18, pitches: 60, hits: 2, strikeouts: 3 },
      { ...appearance('relief'), started: false, outs: 9, pitches: 30, hits: 1, strikeouts: 2 },
    ],
  };
  expect(gameMomentum('g2', combined, home)[arm].pitchingShutout).toBe(false);
  const partial = { ...away, pitchingAppearances: [{ ...appearance(arm), pitches: 70 }] };
  expect(gameMomentum('partial', partial, home)[arm].pitchingShutout).toBeUndefined();
  const ambiguous = {
    ...blank(original.away),
    battingOrder: [{ playerId: player, slot: 0, roles: ['DH' as const] }],
  };
  expect(gameMomentum('ambiguous', ambiguous, home)[player]).toEqual({ gameId: 'ambiguous' });
  const legacy = { ...away, pitchingAppearances: undefined };
  expect(gameMomentum('g2', legacy, home)[arm].pitchingShutout).toBeUndefined();
  const legacyPitcher = { ...legacy, batting: [] };
  expect(
    gameMomentum('legacy', legacyPitcher, home, undefined, {
      fixture: exhibitionFixture,
      engine: 4,
    })[arm],
  ).toEqual({ gameId: 'legacy' });
  const unplayedStarter = {
    ...legacyPitcher,
    pitching: { ...legacyPitcher.pitching, pitches: 0, outs: 0, hits: 0, strikeouts: 0 },
  };
  expect(
    gameMomentum('legacy', unplayedStarter, home, undefined, {
      fixture: exhibitionFixture,
      engine: 4,
    })[arm],
  ).toBeUndefined();
  const forfeit: GameForfeit = {
    stage: 'inGame',
    inning: 5,
    countsStats: true,
    losingSide: 'home',
  };
  expect(gameMomentum('g3', away, home, forfeit)[arm]).toEqual({
    gameId: 'g3',
    battingHit: true,
    pitchingShutout: false,
  });
});

it('selects one latest committed appearance across clubs and seasons with a cutoff', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE scheduled_games(id TEXT PRIMARY KEY,season_id TEXT,slate INTEGER,slot INTEGER,
      scheduled_at INTEGER,away_season_id TEXT,away_slot INTEGER);
    CREATE VIEW season_schedule AS
      SELECT *,season_id AS calendar_season_id,slot AS calendar_slot FROM scheduled_games
      UNION ALL SELECT *,away_season_id,away_slot FROM scheduled_games WHERE away_season_id IS NOT NULL;
    CREATE TABLE league_game_results(game_id TEXT,completed_at INTEGER,box_score TEXT,
      forfeiting_side TEXT,counts_stats INTEGER);
    CREATE TABLE league_game_runs(game_id TEXT,inputs TEXT);
  `);
  const schedule = db.prepare('INSERT INTO scheduled_games VALUES(?,?,?,?,?,?,?)');
  const final = db.prepare('INSERT INTO league_game_results VALUES(?,?,?,?,?)');
  const save = (
    id: string,
    season: string,
    slate: number,
    slot: number,
    at: number,
    completed: number,
    box: TeamBoxScore,
  ) => {
    schedule.run(id, season, slate, slot, at, null, null);
    final.run(id, completed, JSON.stringify({ away: box, home }), null, 1);
    db.prepare('INSERT INTO league_game_runs VALUES(?,?)').run(id, '{}');
  };
  save('old', 'old-season', 10, 1, 100, 100, away);
  save('tie-old', 'old-season', 100, 1, 190, 200, {
    ...blank(original.away),
    batting: [line(arm, 1)],
  });
  save('trade', 'new-season', 1, 1, 200, 200, {
    ...blank(original.away),
    batting: [line(arm, 0)],
    pitchingAppearances: [{ ...appearance('trade-pitcher'), hits: 0, strikeouts: 0 }],
  });
  save('future-slot', 'new-season', 2, 2, 300, 200, away);
  save('future-time', 'another-season', 1, 1, 400, 200, away);
  save('future-commit', 'another-season', 1, 2, 200, 301, away);
  schedule.run('current', 'new-season', 2, 1, 300, null, null);
  const actual = readPlayerMomentum(db, [player, arm, 'unknown'], {
    gameId: 'current',
    completedBefore: 300,
  });
  expect(actual[player]).toEqual({ gameId: 'old', battingHit: true, pitchingShutout: false });
  expect(actual[arm]).toEqual({ gameId: 'trade', battingHit: false, pitchingShutout: false });
  expect(actual.unknown).toBeUndefined();

  save('no-inputs', 'another-season', 1, 3, 210, 220, {
    ...blank(original.away),
    batting: [line(player, 0)],
    pitchingAppearances: undefined,
  });
  db.prepare('DELETE FROM league_game_runs WHERE game_id=?').run('no-inputs');
  expect(readPlayerMomentum(db, [player], { gameId: 'current', completedBefore: 300 })).toEqual({
    [player]: { gameId: 'no-inputs', battingHit: false },
  });

  schedule.run('partial', 'another-season', 1, 4, 220, null, null);
  final.run('partial', 230, JSON.stringify({ away: { batting: [line(player, 1)] } }), null, 1);
  expect(readPlayerMomentum(db, [player], { gameId: 'current', completedBefore: 300 })).toEqual({
    [player]: { gameId: 'partial', battingHit: true },
  });

  schedule.run('unknown-line', 'another-season', 1, 5, 230, null, null);
  final.run(
    'unknown-line',
    240,
    JSON.stringify({ away: { batting: [{ playerId: player }] }, home }),
    null,
    1,
  );
  expect(readPlayerMomentum(db, [player], { gameId: 'current', completedBefore: 300 })).toEqual({
    [player]: { gameId: 'unknown-line' },
  });

  schedule.run('incomplete', 'another-season', 2, 1, 200, null, null);
  final.run('incomplete', 250, '{}', null, 1);
  db.prepare('INSERT INTO league_game_runs VALUES(?,?)').run(
    'incomplete',
    JSON.stringify({ fixture: exhibitionFixture, engine: 9 }),
  );
  expect(readPlayerMomentum(db, [player], { gameId: 'current', completedBefore: 300 })).toEqual({
    [player]: { gameId: 'incomplete' },
  });

  const bench = { ...exhibitionFixture.away.lineup[0], id: 'reserve-batter' };
  const reliever = {
    ...exhibitionFixture.away.startingPitcher,
    id: 'reserve-pitcher',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball' as const, velocity: 90 }] as const,
  };
  save('reserve-old', 'old-season', 11, 1, 150, 150, {
    ...away,
    batting: [line(bench.id, 1)],
    pitchingAppearances: [appearance(reliever.id)],
  });
  const boundary = { gameId: 'current', completedBefore: 300 };
  expect(readPlayerMomentum(db, [bench.id, reliever.id], boundary)).toMatchObject({
    [bench.id]: { gameId: 'reserve-old', battingHit: true },
    [reliever.id]: { gameId: 'reserve-old', pitchingShutout: true },
  });
  schedule.run('reserve-missing', 'another-season', 3, 1, 250, null, null);
  final.run('reserve-missing', 260, JSON.stringify({ home }), null, 1);
  db.prepare('INSERT INTO league_game_runs VALUES(?,?)').run(
    'reserve-missing',
    JSON.stringify({
      fixture: {
        ...exhibitionFixture,
        away: { ...exhibitionFixture.away, available: { bench: [bench], relief: [reliever] } },
      },
      engine: 9,
    }),
  );
  expect(readPlayerMomentum(db, [bench.id, reliever.id], boundary)).toEqual({
    [bench.id]: { gameId: 'reserve-missing' },
    [reliever.id]: { gameId: 'reserve-missing' },
  });
});
