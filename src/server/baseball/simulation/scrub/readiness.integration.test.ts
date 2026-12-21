import { expect, it } from 'vitest';
import type { GameResult, TeamBoxScore } from '#models/game-result';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeReadiness, readReadiness } from '#server/baseball/players/readiness/repository';
import { advanceReadiness } from '#server/baseball/players/readiness/policy';
import { applyScrubReadiness } from './readiness.ts';

function setup() {
  const db = openLeagueDatabase();
  // The scrub runtime owns this replaceable record; no archive/receipt table is needed.
  db.exec(`CREATE TABLE IF NOT EXISTS scrub_current_game (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT UNIQUE NOT NULL,
    slot_date TEXT NOT NULL, frozen TEXT NOT NULL, cursor INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('playing','final')), snapshot TEXT NOT NULL,
    readiness_applied INTEGER NOT NULL DEFAULT 0 CHECK(readiness_applied IN (0,1))) STRICT;`);
  for (const id of ['grow', 'decline', 'runner', 'unused']) {
    db.prepare("INSERT INTO players(id,role,player) VALUES(?,'batter',?)").run(
      id,
      JSON.stringify({ id, name: id, traits: { reads: 1, composure: 1 } }),
    );
    initializeReadiness(db, id);
  }
  db.prepare(
    'UPDATE player_readiness SET potential=1,readiness=-0.4,peak=-0.4 WHERE player_id=?',
  ).run('grow');
  db.prepare(
    'UPDATE player_readiness SET potential=1,readiness=0.2,peak=0.2 WHERE player_id=?',
  ).run('decline');
  db.prepare(
    'UPDATE player_readiness SET potential=1,readiness=-0.4,peak=-0.4 WHERE player_id=?',
  ).run('runner');
  const players = Object.fromEntries(
    ['grow', 'decline', 'runner', 'unused'].map((id) => [
      id,
      { competition: 'scrub' as const, traits: { reads: -1, composure: -1 } },
    ]),
  );
  const frozen = {
    fixture: {
      away: { startingPitcher: { id: 'grow' } },
      home: { startingPitcher: { id: 'decline' } },
    },
    readiness: { policyVersion: 1, players },
  } as unknown as FrozenGame;
  const blank = {
    batting: [],
    pitching: { outs: 0 },
    pitchingAppearances: [],
    fielding: [],
  } as unknown as TeamBoxScore;
  const result = {
    away: {
      ...blank,
      batting: [{ playerId: 'grow', atBats: 4, walks: 0 }],
      details: { batting: { grow: { plateAppearances: 4 } } },
      pitchingAppearances: [{ playerId: 'grow', outs: 9 }],
      fielding: [{ playerId: 'grow', outs: 27 }],
    },
    home: {
      ...blank,
      batting: [{ playerId: 'decline', atBats: 4, walks: 0 }],
      details: { batting: { decline: { plateAppearances: 4 } } },
    },
    plays: [],
    substitutions: [{ changes: [{ incomingId: 'runner', position: 'PR' }] }],
  } as unknown as GameResult;
  db.prepare(
    "INSERT INTO scrub_current_game(singleton,id,slot_date,frozen,cursor,status,snapshot) VALUES(1,'scrub-1','2026-12-08',?,1,'final',?)",
  ).run(JSON.stringify(frozen), JSON.stringify({ status: 'final', result }));
  return { db, frozen, result };
}

it('changes only actual participants once, caps two-way exposure, and uses frozen traits for growth and decline', () => {
  const { db: opened, frozen, result } = setup();
  using db = opened;
  const before = new Map(
    ['grow', 'decline', 'runner', 'unused'].map((id) => [id, readReadiness(db, id)!]),
  );
  const profiles = db.prepare('SELECT * FROM players ORDER BY id').all();
  expect(inTransaction(db, () => applyScrubReadiness(db, 'scrub-1', frozen, result))).toBe(true);
  for (const [id, exposure] of [
    ['grow', 1],
    ['decline', 1],
    ['runner', 0.25],
  ] as const) {
    const expected = advanceReadiness(before.get(id)!, exposure, 'scrub', {
      reads: -1,
      composure: -1,
    });
    expect(readReadiness(db, id)).toEqual({ ...expected, revision: expected.revision + 1 });
  }
  expect(readReadiness(db, 'grow')!.readiness).toBeGreaterThan(before.get('grow')!.readiness);
  expect(readReadiness(db, 'decline')!.readiness).toBeLessThan(before.get('decline')!.readiness);
  expect(readReadiness(db, 'unused')).toEqual(before.get('unused'));
  const after = db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all();
  expect(inTransaction(db, () => applyScrubReadiness(db, 'scrub-1', frozen, result))).toBe(false);
  expect(db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all()).toEqual(after);
  expect(db.prepare('SELECT * FROM players ORDER BY id').all()).toEqual(profiles);
  for (const table of [
    'league_game_runs',
    'league_game_events',
    'league_game_results',
    'readiness_sources',
    'scouting_evaluations',
    'player_injuries',
    'notable_game_tracking',
  ])
    expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n).toBe(0);
});

it('reads the latest committed state and keeps mid-game signings independent of frozen scrub context', () => {
  const { db: opened, frozen, result } = setup();
  using db = opened;
  db.exec(
    "INSERT INTO leagues(id,name) VALUES('l','L'); INSERT INTO divisions VALUES('d','l','D',1);     INSERT INTO teams(id,division_id,ordinal,name,location,abbreviation,style) VALUES('t','d',1,'T','C','TT','balanced'); INSERT INTO player_memberships(player_id,team_id,role,slot) VALUES('grow','t','batter',1)",
  );
  db.prepare(
    'UPDATE player_readiness SET readiness=-0.2,peak=0,revision=revision+1 WHERE player_id=?',
  ).run('grow');
  const current = readReadiness(db, 'grow')!;
  inTransaction(db, () => applyScrubReadiness(db, 'scrub-1', frozen, result));
  const expected = advanceReadiness(current, 1, 'scrub', frozen.readiness!.players.grow.traits);
  expect(readReadiness(db, 'grow')).toEqual({ ...expected, revision: current.revision + 1 });
  expect(
    db.prepare('SELECT team_id FROM player_memberships WHERE player_id=?').get('grow')?.team_id,
  ).toBe('t');
});

it('requires the final current source and rolls its applied flag back with all readiness changes', () => {
  const { db: opened, frozen, result } = setup();
  using db = opened;
  const before = db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all();
  expect(() => applyScrubReadiness(db, 'scrub-1', frozen, result)).toThrow('writer transaction');
  expect(inTransaction(db, () => applyScrubReadiness(db, 'replaced-game', frozen, result))).toBe(
    false,
  );
  db.exec("UPDATE scrub_current_game SET status='playing'");
  expect(inTransaction(db, () => applyScrubReadiness(db, 'scrub-1', frozen, result))).toBe(false);
  db.exec("UPDATE scrub_current_game SET status='final'");
  expect(() =>
    inTransaction(db, () => {
      applyScrubReadiness(db, 'scrub-1', frozen, result);
      throw new Error('final save failed');
    }),
  ).toThrow('final save failed');
  expect(
    db.prepare('SELECT readiness_applied FROM scrub_current_game').get()?.readiness_applied,
  ).toBe(0);
  expect(db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all()).toEqual(before);
  expect(inTransaction(db, () => applyScrubReadiness(db, 'scrub-1', frozen, result))).toBe(true);
});

it('consumes zero-exposure, non-stat forfeit and unmarked legacy finals without training people', () => {
  for (const kind of ['empty', 'forfeit', 'legacy'] as const) {
    const { db: opened, frozen, result } = setup();
    using db = opened;
    const before = db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all();
    const blank = {
      batting: [],
      pitching: { outs: 0 },
      pitchingAppearances: [],
      fielding: [],
    } as unknown as TeamBoxScore;
    const source = kind === 'legacy' ? { ...frozen, readiness: undefined } : frozen;
    const final =
      kind === 'empty'
        ? ({ away: blank, home: blank, plays: [] } as unknown as GameResult)
        : kind === 'forfeit'
          ? {
              ...result,
              forfeit: {
                stage: 'pregame' as const,
                countsStats: false,
                losingSide: 'away' as const,
                inning: 1,
              },
            }
          : result;
    expect(inTransaction(db, () => applyScrubReadiness(db, 'scrub-1', source, final))).toBe(true);
    expect(db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all()).toEqual(before);
    expect(
      db.prepare('SELECT readiness_applied FROM scrub_current_game').get()?.readiness_applied,
    ).toBe(1);
  }
});

it('rolls back a partial participant update when a marked source carries the wrong competition', () => {
  const { db: opened, frozen, result } = setup();
  using db = opened;
  const before = db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all();
  const invalid: FrozenGame = {
    ...frozen,
    readiness: {
      ...frozen.readiness!,
      players: {
        ...frozen.readiness!.players,
        decline: { competition: 'sun', traits: {} },
      },
    },
  };
  expect(() =>
    inTransaction(db, () => applyScrubReadiness(db, 'scrub-1', invalid, result)),
  ).toThrow('frozen scrub');
  expect(db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all()).toEqual(before);
  expect(
    db.prepare('SELECT readiness_applied FROM scrub_current_game').get()?.readiness_applied,
  ).toBe(0);
});
