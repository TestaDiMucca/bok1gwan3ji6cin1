import { expect, it } from 'vitest';
import type { LeagueBatter } from '#models/league/league';
import { readScrubPool } from '#server/baseball/simulation/scrub/freeze';
import {
  canCover,
  withTrainedPositions,
} from '#simulation/rules/substitutions/position-eligibility';
import { retirementPolicy } from '#data/offseason/retirement-policy';
import {
  fixture,
  complete,
  round,
  unsignedBatter,
  preferences,
} from '#server/baseball/offseason/market/tests/market-fixture';
import { inTransaction } from '#server/infrastructure/storage/database';
import { randomFor } from '#helpers/generation/selection';
import { releaseContract, signContract } from '#server/baseball/offseason/finance/ledger';
import { finishPoolMarket, retirementChance } from './retirement.ts';
import { readMarketReports } from './report.ts';
import { generateRoster } from '#server/world/seeding/players/roster';

it('raises retirement pressure for older surplus players after the protected markets', () => {
  const batter = generateRoster({ teamId: 'retirement', seed: 71, style: 'balanced' }).lineup[0];
  const young = { role: 'batter' as const, readiness: 0, profile: { ...batter, age: 25 } };
  const old = { ...young, profile: { ...batter, age: 45 } };
  expect(retirementChance(2, old, 100)).toBe(0);
  expect(retirementChance(3, old, 100)).toBeGreaterThan(retirementChance(3, young, 100));
  expect(retirementChance(6, young, 100)).toBeGreaterThan(retirementChance(5, young, 100));
  expect(retirementChance(3, young, 100)).toBeGreaterThan(retirementChance(3, young, 18));
});

it('lowers retirement chances for stronger players in a seeded roster sample', () => {
  const players = Array.from(
    { length: 8 },
    (_, seed) => generateRoster({ teamId: `sample-${seed}`, seed, style: 'balanced' }).lineup,
  ).flat();
  const chances = (strength: number) =>
    players.map((player) =>
      retirementChance(
        4,
        {
          role: 'batter',
          readiness: 0,
          profile: {
            ...player,
            age: 30,
            battingProfile: { ...player.battingProfile, contact: strength, power: strength },
            fieldingProfile: { ...player.fieldingProfile, handling: strength, arm: strength },
            traits: { ...player.traits, reads: strength, speed: strength },
          },
        },
        100,
      ),
    );
  const weak = chances(-0.8),
    strong = chances(0.8);
  expect(weak.every((chance, index) => chance > strong[index])).toBe(true);
});

it('records eligibility during real market rounds and finalizes it only once', () => {
  using db = fixture();
  complete(db);
  const player = unsignedBatter(db, 'Waiting');
  preferences(db, player, 1000);
  db.exec(
    "UPDATE offseason_windows SET phase='market',round=10,next_due=0,paused=0; UPDATE offseason_clock SET next_due=0,paused=0 WHERE id=1",
  );
  round(db, 30000);
  expect(
    db
      .prepare(
        "SELECT 1 FROM market_pool_candidates WHERE season_id='continental-1' AND player_id=?",
      )
      .get(player),
  ).toBeTruthy();
  expect(
    db.prepare('SELECT 1 FROM player_market_exposures WHERE player_id=?').get(player),
  ).toBeUndefined();
  round(db, 60000);
  expect(
    db.prepare('SELECT outcome,streak FROM player_market_exposures WHERE player_id=?').get(player),
  ).toMatchObject({ outcome: 'exposed', streak: 1 });
  inTransaction(db, () => expect(finishPoolMarket(db, 'continental-1', 70000)).toBe(false));
  expect(
    db.prepare('SELECT count FROM player_unsigned_streaks WHERE player_id=?').get(player)?.count,
  ).toBe(1);
});

it('retires an eligible surplus player through the final market round', () => {
  using db = fixture();
  complete(db);
  const seed = Number(db.prepare("SELECT seed FROM seasons WHERE id='continental-1'").get()!.seed);
  const target = Array.from({ length: 100 }, (_, index) => `surplus-${index}`).find(
    (id) => randomFor(seed, `retirement/continental-1/${id}`)() < 0.1,
  )!;
  const base = JSON.parse(
    String(db.prepare("SELECT player FROM club_roster WHERE role='batter' LIMIT 1").get()!.player),
  );
  const insert = db.prepare("INSERT INTO players(id,role,player) VALUES(?,'batter',?)");
  for (const id of [target, ...Array.from({ length: 40 }, (_, index) => `reserve-${index}`)])
    insert.run(
      id,
      JSON.stringify({
        ...base,
        id,
        position: 'C',
        secondaryPositions: [],
        trainedPositions: undefined,
        age: 80,
      }),
    );
  preferences(db, target, 1000);
  db.prepare('INSERT INTO player_unsigned_streaks VALUES(?,2)').run(target);
  db.exec(
    "UPDATE offseason_windows SET phase='market',round=11,next_due=0,paused=0; UPDATE offseason_clock SET next_due=0,paused=0 WHERE id=1",
  );
  round(db, 30000);
  expect(db.prepare('SELECT retired FROM players WHERE id=?').get(target)?.retired).toBe(1);
  expect(
    db
      .prepare(
        "SELECT outcome,streak FROM player_market_exposures WHERE season_id='continental-1' AND player_id=?",
      )
      .get(target),
  ).toMatchObject({ outcome: 'retired', streak: 3 });
  expect(readMarketReports(db, 'continental')[0].retired).toBeGreaterThanOrEqual(1);
});

it('counts distinct completed markets, protects scarce positions and resets on signing', () => {
  using db = fixture();
  const seed = Number(db.prepare("SELECT seed FROM seasons WHERE id='continental-1'").get()!.seed);
  db.exec(`INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
    SELECT 'continental-2',league_id,2,seed,preset,rules,tuning_profile FROM seasons WHERE id='continental-1';
    INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
    SELECT 'continental-3',league_id,3,seed,preset,rules,tuning_profile FROM seasons WHERE id='continental-1';`);
  const id = Array.from({ length: 100 }, (_, i) => `pool-${i}`).find(
    (value) => randomFor(seed, `retirement/continental-3/${value}`)() < 0.1,
  )!;
  const batter = String(
    db.prepare("SELECT player FROM club_roster WHERE role='batter' LIMIT 1").get()!.player,
  );
  const pitcher = String(
    db.prepare("SELECT player FROM club_roster WHERE role='pitcher' LIMIT 1").get()!.player,
  );
  const insert = db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)');
  for (const position of ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'P']) {
    for (let i = 0; i < 2; i++) {
      const key = `cover-${position}-${i}`;
      const profile = JSON.parse(position === 'P' ? pitcher : batter);
      insert.run(
        key,
        position === 'P' ? 'pitcher' : 'batter',
        JSON.stringify({
          ...profile,
          id: key,
          position,
          secondaryPositions: [],
          trainedPositions: undefined,
        }),
      );
    }
  }
  insert.run(
    id,
    'batter',
    JSON.stringify({
      ...JSON.parse(batter),
      id,
      position: 'C',
      secondaryPositions: [],
      trainedPositions: undefined,
      age: 80,
    }),
  );
  const candidate = db.prepare(
    'INSERT INTO market_pool_candidates(season_id,player_id) VALUES(?,?)',
  );
  for (const season of ['continental-1', 'continental-2', 'continental-3']) {
    candidate.run(season, id);
    candidate.run(season, 'cover-P-0');
    inTransaction(db, () => expect(finishPoolMarket(db, season, 1)).toBe(true));
    inTransaction(db, () => expect(finishPoolMarket(db, season, 2)).toBe(false));
  }
  expect(db.prepare('SELECT retired FROM players WHERE id=?').get(id)?.retired).toBe(1);
  expect(db.prepare("SELECT retired FROM players WHERE id='cover-P-0'").get()?.retired).toBe(0);
  expect(
    db
      .prepare('SELECT streak FROM player_market_exposures WHERE player_id=? ORDER BY season_id')
      .all(id),
  ).toEqual([{ streak: 1 }, { streak: 2 }, { streak: 3 }]);
  expect(readMarketReports(db, 'continental')[0]).toMatchObject({ season: 3, retired: 1 });
  inTransaction(db, () =>
    signContract(
      db,
      'cover-P-0',
      'north-1',
      { operationKey: 'test-pool-sign', salary: 5, seasons: 1 },
      3,
    ),
  );
  expect(
    db.prepare("SELECT 1 FROM player_unsigned_streaks WHERE player_id='cover-P-0'").get(),
  ).toBeUndefined();
  inTransaction(db, () => releaseContract(db, 'cover-P-0', 'test-pool-release', 4));
  db.exec(`INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
    SELECT 'continental-4',league_id,4,seed,preset,rules,tuning_profile FROM seasons WHERE id='continental-1';
    INSERT INTO market_pool_candidates VALUES('continental-4','cover-P-0');`);
  inTransaction(db, () => finishPoolMarket(db, 'continental-4', 5));
  expect(
    db
      .prepare(
        "SELECT streak FROM player_market_exposures WHERE season_id='continental-4' AND player_id='cover-P-0'",
      )
      .get()?.streak,
  ).toBe(1);
});

it('matches full-pool decisions across batches when the pool changes', () => {
  using db = fixture();
  const season = 'continental-1';
  const seed = Number(db.prepare('SELECT seed FROM seasons WHERE id=?').get(season)!.seed);
  const batter = JSON.parse(
    String(db.prepare("SELECT player FROM players WHERE role='batter' LIMIT 1").get()!.player),
  );
  const pitcher = JSON.parse(
    String(db.prepare("SELECT player FROM players WHERE role='pitcher' LIMIT 1").get()!.player),
  );
  const insert = db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)');
  const candidate = db.prepare(
    'INSERT INTO market_pool_candidates(season_id,player_id) VALUES(?,?)',
  );
  const streak = db.prepare('INSERT INTO player_unsigned_streaks(player_id,count) VALUES(?,2)');
  const field = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'P'] as const;
  for (let i = 0; i < 140; i++) {
    const id = 'test-pool-' + String(i).padStart(3, '0');
    const position = field[i % field.length];
    const role = position === 'P' ? 'pitcher' : 'batter';
    insert.run(
      id,
      role,
      JSON.stringify({
        ...(role === 'pitcher' ? pitcher : batter),
        id,
        position,
        secondaryPositions: [],
        trainedPositions: i % 5 === 0 ? ['C', 'SS'] : undefined,
        ...(i % 7 === 0 && {
          superUtilityActive: true,
          throws: 'left',
          quirks: [{ key: 'superUtility', strength: 1 }],
        }),
      }),
    );
    candidate.run(season, id);
    streak.run(id);
  }
  const covers = (
    person: ReturnType<typeof readScrubPool>[number],
    position: (typeof field)[number],
  ) =>
    position === 'P'
      ? person.role === 'pitcher'
      : person.role === 'batter' &&
        canCover(withTrainedPositions(person.profile as LeagueBatter), position);
  for (let batch = 0; batch < 3; batch++) {
    const pool = new Map(readScrubPool(db).map((person) => [person.profile.id, person]));
    const pending = db
      .prepare(
        `SELECT player_id FROM market_pool_candidates c WHERE season_id=?
      AND NOT EXISTS(SELECT 1 FROM player_market_exposures e WHERE e.season_id=c.season_id AND e.player_id=c.player_id)
      ORDER BY player_id LIMIT 64`,
      )
      .all(season);
    const expected: [string, string][] = [];
    for (const row of pending) {
      const id = String(row.player_id);
      const person = pool.get(id)!;
      const protectedPosition = field.some(
        (position) =>
          covers(person, position) &&
          [...pool.values()].filter((entry) => covers(entry, position)).length <=
            retirementPolicy.minimumPerPosition,
      );
      const retire =
        pool.size > retirementPolicy.minimumScrubPlayers &&
        !protectedPosition &&
        randomFor(seed, `retirement/${season}/${id}`)() < retirementChance(3, person, pool.size);
      expected.push([id, retire ? 'retired' : 'exposed']);
      if (retire) pool.delete(id);
    }
    inTransaction(db, () => finishPoolMarket(db, season, batch + 1));
    for (const [id, outcome] of expected)
      expect(
        db
          .prepare('SELECT outcome FROM player_market_exposures WHERE season_id=? AND player_id=?')
          .get(season, id)?.outcome,
      ).toBe(outcome);
    if (batch === 0) {
      insert.run('new-pitcher', 'pitcher', JSON.stringify({ ...pitcher, id: 'new-pitcher' }));
    }
  }
});
