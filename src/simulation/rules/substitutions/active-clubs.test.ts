import { expect, it } from 'vitest';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import { standardV7 } from '#data/simulation/profiles/standard-v7';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { smallBallerTuning } from '#data/simulation/managers/personalities';
import { exhibitionFixture } from '#fixtures/exhibition';
import { randomFor } from '#helpers/generation/selection';
import type { ExhibitionFixture, ExhibitionTeam, LineupPlayer } from '#models/exhibition';
import type { GameInjury } from '#models/game-result';
import { createScorecard } from '#simulation/scoring/score-game';
import { activeFielders, createActiveClubs } from './active-clubs.ts';
import { openingState, type GameState } from '#simulation/rules/game-flow';

const injury = (
  side: GameInjury['side'],
  playerId: string,
  role: GameInjury['role'],
): GameInjury => ({
  sequence: 8,
  batting: 'away',
  inning: 1,
  afterPlateAppearances: 2,
  side,
  playerId,
  role,
  gamesOut: 5,
});

function reserve(id: string, original: LineupPlayer, contact: number, speed: number): LineupPlayer {
  return { ...original, id, traits: { speed }, battingProfile: { contact } };
}

it('preserves worthwhile pinch hits and adds only positive-matchup Tinker chances on the same seeds', () => {
  const { away } = exhibitionFixture;
  const state = {
    ...openingState,
    inning: 8,
    bases: [null, away.lineup[1].id, null] as [null, string, null],
    nextBatter: { away: 0, home: 0 },
  };
  const matchupKey = 'manager/tinker-pinch-hit-v1/8/away/0/base-hitter/tinker-hitter';
  const extraSeed = Array.from({ length: 100 }, (_, seed) => seed).find((seed) => {
    const draw = randomFor(seed, matchupKey)();
    return draw >= 0.25 && draw < 0.5;
  })!;
  const baselineSeed = Array.from({ length: 100 }, (_, seed) => seed).find(
    (seed) => randomFor(seed, matchupKey)() > 0.6,
  )!;

  const attempt = (tinker: boolean, seed: number, marginal: boolean) => {
    const batter = {
      ...reserve('base-hitter', away.lineup[0], marginal ? 0.9 : -1, 0),
      bats: 'right' as const,
    };
    const candidate = {
      ...reserve('tinker-hitter', batter, marginal ? 1 : 1, 0),
      bats: 'left' as const,
    };
    const team = {
      ...away,
      lineup: [batter, ...away.lineup.slice(1)],
      managerQuirks: tinker ? [{ key: 'tinker' as const, strength: 1 }] : [],
      managerQuirkTuning: smallBallerTuning,
      available: { bench: [candidate], relief: [] },
    };
    const fixture = { ...exhibitionFixture, seed, away: team };
    const staff = {
      ...standardV7.staff,
      manager: {
        ...standardV7.staff.manager,
        pinchHitThreshold: marginal ? 1 : 0,
      },
    };
    const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
    return clubs.prepare(state, true).changes.map(({ incomingId }) => incomingId);
  };

  expect(attempt(false, baselineSeed, false)).toEqual(['tinker-hitter']);
  expect(attempt(true, baselineSeed, false)).toEqual(['tinker-hitter']);
  expect(attempt(false, extraSeed, true)).toEqual([]);
  expect(attempt(true, extraSeed, true)).toEqual(['tinker-hitter']);
});

it.each([standardV5.staff, standardV7.staff])(
  'uses legal pinch hitters and runners once and retains their slots (%#)',
  (staff) => {
    const away = exhibitionFixture.away;
    const [runner, hitter] = away.lineup;
    const runners = reserve('pinch-runner', runner, 0, 1);
    const better = reserve('pinch-hitter', hitter, 1, 0);
    const catcher = { ...better, id: 'backup-catcher', secondaryPositions: ['C'] as const };
    const offense = {
      ...away,
      lineup: [
        reserve(runner.id, runner, 0, -1),
        reserve(hitter.id, hitter, -1, 0),
        ...away.lineup.slice(2),
      ],
      available: { bench: [runners, catcher, better], relief: [] },
    } satisfies ExhibitionTeam;
    const fixture = { ...exhibitionFixture, away: offense };
    const score = createScorecard(fixture, 3);
    const clubs = createActiveClubs(fixture, staff, score);
    const state: GameState = {
      ...openingState,
      inning: 8,
      bases: [null, runner.id, null],
      nextBatter: { away: 1, home: 0 },
    };

    expect(clubs.prepare(state, false)).toEqual({ state, changes: [] });
    const changes = clubs.prepare(state, true);
    expect(changes.state.bases).toEqual([null, 'pinch-runner', null]);
    expect(changes.changes).toMatchObject([
      { slot: 0, incomingId: 'pinch-runner', position: 'PR' },
      { slot: 1, incomingId: 'pinch-hitter', position: 'PH' },
    ]);
    expect(clubs.prepare(changes.state, true).changes).toEqual([]);
    clubs.prepare({ ...openingState, inning: 8, batting: 'home' }, true);
    const active = clubs.fixture().away;
    expect(new Set(Object.values(activeFielders(active))).size).toBe(9);
    expect(active.lineup.slice(0, 2).map(({ id }) => id)).toEqual(['pinch-runner', 'pinch-hitter']);
    expect(score.boxScore().away.battingOrder?.filter(({ slot }) => slot < 2)).toMatchObject([
      { playerId: runner.id, slot: 0 },
      { playerId: 'pinch-runner', slot: 0 },
      { playerId: hitter.id, slot: 1 },
      { playerId: 'pinch-hitter', slot: 1 },
    ]);
  },
);

it('allows a pinch hitter who can catch to replace a fielder only when another viable spare catcher remains', () => {
  const { away } = exhibitionFixture;
  const hitter = { ...reserve(away.lineup[0].id, away.lineup[0], -0.6, 0), bats: 'right' as const };
  const catcher = {
    ...reserve('catcher-hitter', hitter, 0.5, 0),
    secondaryPositions: ['CF'] as const,
    position: 'C' as const,
  };
  const backup = { ...catcher, id: 'backup', secondaryPositions: [] };
  const state = { ...openingState, inning: 8, outs: 1 };
  for (const [bench, expected] of [
    [[catcher], []],
    [[catcher, backup], [catcher.id]],
  ] as const) {
    const fixture = {
      ...exhibitionFixture,
      away: {
        ...away,
        lineup: [hitter, ...away.lineup.slice(1)],
        available: { bench, relief: [] },
      },
    };
    const score = createScorecard(fixture, 3);
    const clubs = createActiveClubs(fixture, standardV7.staff, score);
    expect(clubs.prepare(state, true).changes.map(({ incomingId }) => incomingId)).toEqual(
      expected,
    );
    clubs.prepare({ ...openingState, inning: 8, batting: 'home' }, true);
    const lineup = clubs.fixture().away.lineup;
    expect(lineup[0].position).toBe('CF');
    expect(
      score.boxScore().away.battingOrder?.find(({ playerId }) => playerId === catcher.id)?.roles,
    ).toEqual(expected.length ? ['PH', 'CF'] : undefined);
  }
});

it('protects a sole emergency catcher path even when it uses multiple trained fielders', () => {
  const { away } = exhibitionFixture;
  const lineup = away.lineup.map((player): LineupPlayer => {
    if (player.position === '1B') return { ...player, secondaryPositions: ['C'] };
    if (player.position === '3B') return { ...player, secondaryPositions: ['1B'] };
    return player.position === 'LF' ? reserve(player.id, player, -1, 0) : player;
  });
  const slot = lineup.findIndex(({ position }) => position === 'LF');
  const outfielder = {
    ...reserve('reserve-fielder', lineup[slot], 1, 0),
    secondaryPositions: ['3B'] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    away: { ...away, lineup, available: { bench: [outfielder], relief: [] } },
  };
  const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 3));
  const state = { ...openingState, inning: 8, nextBatter: { away: slot, home: 0 } };
  expect(clubs.prepare(state, true).changes).toEqual([]);
});

it('uses the incoming pitcher for the pinch-hit matchup after honoring the mid-inning minimum', () => {
  const { away, home } = exhibitionFixture;
  const hitter = reserve(away.lineup[0].id, away.lineup[0], -0.6, 0);
  const left = { ...reserve('left-hitter', hitter, 0.5, 0), bats: 'left' as const };
  const right = { ...left, id: 'right-hitter', bats: 'right' as const };
  const arm = {
    ...home.startingPitcher,
    id: 'new-pitcher',
    throws: 'left' as const,
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 94 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...away,
      lineup: [hitter, ...away.lineup.slice(1)],
      available: { bench: [left, right], relief: [] },
    },
    home: {
      ...home,
      startingPitcher: { ...home.startingPitcher, throws: 'right' as const },
      available: { bench: [], relief: [arm] },
    },
  };
  const staff = {
    ...standardV7.staff,
    manager: { ...standardV7.staff.manager, hookThreshold: 0, preservation: 0 },
  };
  const blocked = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
  for (let count = 0; count < 2; count++) blocked.settle('home', 0, true, false);
  const state = { ...openingState, inning: 8, outs: 1 };
  expect(blocked.prepare(state, true).changes.map(({ incomingId }) => incomingId)).toEqual([
    left.id,
  ]);
  const allowed = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
  for (let count = 0; count < 3; count++) allowed.settle('home', 0, true, false);
  expect(allowed.prepare(state, true).changes.map(({ incomingId }) => incomingId)).toEqual([
    arm.id,
    right.id,
  ]);
});

it('records a fielding replacement with no plate appearances and leaves the DH in place', () => {
  const home = exhibitionFixture.home;
  const slot = home.lineup.findIndex(({ position }) => position === 'CF');
  const current = home.lineup[slot];
  const weak = {
    ...current,
    fieldingProfile: { handling: -1, arm: -1 },
    traits: { speed: -1, reads: -1 },
  };
  const sub = {
    ...current,
    id: 'defensive-reserve',
    fieldingProfile: { handling: 1, arm: 1 },
    traits: { speed: 1, reads: 1 },
  };
  const fixture = {
    ...exhibitionFixture,
    home: {
      ...home,
      lineup: home.lineup.map((player, index) => (index === slot ? weak : player)),
      available: { bench: [sub], relief: [] },
    },
  };
  const score = createScorecard(fixture, 3);
  const clubs = createActiveClubs(fixture, standardV5.staff, score);
  const { changes } = clubs.prepare(
    { ...openingState, inning: 9, runs: { away: 0, home: 1 } },
    true,
  );
  expect(changes).toEqual([
    {
      team: 'home',
      outgoingId: current.id,
      incomingId: sub.id,
      position: 'CF',
      slot,
      reason: 'defense',
    },
  ]);
  expect(clubs.fixture().home.lineup.find(({ position }) => position === 'DH')).toEqual(
    home.lineup.find(({ position }) => position === 'DH'),
  );
  expect(score.boxScore().home.details?.batting[sub.id].plateAppearances).toBe(0);
});

it('replaces an injured runner in the batting slot and follows them onto the field', () => {
  const current = exhibitionFixture.away.lineup[0];
  const sub = { ...current, id: 'running-reserve' };
  const fixture = {
    ...exhibitionFixture,
    away: { ...exhibitionFixture.away, available: { bench: [sub], relief: [] } },
  };
  const score = createScorecard(fixture, 3);
  const clubs = createActiveClubs(fixture, standardV5.staff, score, true);
  const state: GameState = {
    ...openingState,
    bases: [current.id, null, null],
    nextBatter: { away: 1, home: 0 },
  };
  clubs.injure(injury('away', current.id, 'runner'));
  const { changes, state: replaced } = clubs.prepare(state, true);
  expect(replaced.bases).toEqual([sub.id, null, null]);
  expect(changes).toEqual([
    {
      team: 'away',
      outgoingId: current.id,
      incomingId: sub.id,
      slot: 0,
      position: 'PR',
      reason: 'injuredPositionPlayer',
    },
  ]);
  const nextHalf = { ...openingState, batting: 'home' } as const;
  expect(clubs.prepare(nextHalf, true).changes).toEqual([]);
  expect(activeFielders(clubs.fixture().away).CF).toBe(sub.id);
  expect(
    score.boxScore().away.battingOrder?.find(({ playerId }) => playerId === sub.id)?.roles,
  ).toEqual(['PR', 'CF']);
});

it('loses the DH to field nine when a fielder is injured and the reserves are exhausted', () => {
  const { home } = exhibitionFixture;
  const dh = home.lineup.find(({ position }) => position === 'DH')!;
  const slot = home.lineup.findIndex(({ position }) => position === 'C');
  const score = createScorecard(exhibitionFixture, 3);
  const clubs = createActiveClubs(exhibitionFixture, standardV5.staff, score, true);
  clubs.injure(injury('home', home.lineup[slot].id, 'fielder'));
  const { changes, forfeit } = clubs.prepare(openingState, true);
  const active = clubs.fixture().home;
  expect(forfeit).toBeUndefined();
  expect(active.lineup[slot]).toMatchObject({ id: home.startingPitcher.id, position: 'P' });
  expect(active.lineup.find(({ id }) => id === dh.id)?.position).toBe('C');
  expect(new Set(Object.values(activeFielders(active))).size).toBe(9);
  expect(changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        reason: 'injuredPositionPlayer',
        incomingId: home.startingPitcher.id,
      }),
      expect.objectContaining({ reason: 'dhLost', outgoingId: dh.id, incomingId: dh.id }),
    ]),
  );
});

it('replaces an injured non-DH pitcher on base and lets the relief pitcher defend afterward', () => {
  const { away } = exhibitionFixture;
  const relief = {
    ...away.startingPitcher,
    id: 'reliever',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 93 }] as const,
  };
  const nonDh = {
    ...away,
    lineup: [
      ...away.lineup.filter(({ position }) => position !== 'DH'),
      { ...away.startingPitcher, position: 'P' as const },
    ],
    available: { bench: [], relief: [relief] },
  };
  const fixture = { ...exhibitionFixture, away: nonDh };
  const score = createScorecard(fixture, 3);
  const clubs = createActiveClubs(fixture, standardV5.staff, score, true);
  clubs.injure(injury('away', away.startingPitcher.id, 'batter'));
  const offense: GameState = { ...openingState, bases: [away.startingPitcher.id, null, null] };
  const replaced = clubs.prepare(offense, true);
  expect(replaced.state.bases).toEqual([relief.id, null, null]);
  expect(replaced.changes).toContainEqual(
    expect.objectContaining({
      incomingId: relief.id,
      slot: 8,
      position: 'PR',
      reason: 'injuredPitcher',
    }),
  );
  const defense = { ...openingState, batting: 'home' as const };
  expect(clubs.prepare(defense, true).changes).toContainEqual(
    expect.objectContaining({
      incomingId: relief.id,
      slot: 8,
      position: 'P',
      reason: 'reassignment',
    }),
  );
  expect(clubs.fixture().away.startingPitcher.id).toBe(relief.id);
});

it('suppresses optional bench substitutions for a team without a manager', () => {
  const away = exhibitionFixture.away;
  const [runner, hitter] = away.lineup;
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...away,
      managerAbsent: true,
      lineup: [
        reserve(runner.id, runner, 0, -1),
        reserve(hitter.id, hitter, -1, 0),
        ...away.lineup.slice(2),
      ],
      available: {
        bench: [reserve('fast', runner, 0, 1), reserve('strong', hitter, 1, 0)],
        relief: [],
      },
    },
  };
  const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 3));
  const state = {
    ...openingState,
    inning: 8,
    bases: [null, runner.id, null] as const,
    nextBatter: { away: 1, home: 0 },
  };
  expect(clubs.prepare(state, true).changes).toEqual([]);
});

it('disables optional tactics after a manager ejection but keeps mandatory pitcher replacement', () => {
  const { away } = exhibitionFixture;
  const [runner, hitter] = away.lineup;
  const arm = {
    ...away.startingPitcher,
    id: 'mandatory-reliever',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball' as const, velocity: 94 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    away: {
      ...away,
      lineup: [
        reserve(runner.id, runner, 0, -1),
        reserve(hitter.id, hitter, -1, 0),
        ...away.lineup.slice(2),
      ],
      managerQuirks: [{ key: 'tinker' as const, strength: 1 }],
      managerQuirkTuning: smallBallerTuning,
      available: {
        bench: [reserve('better-hitter', hitter, 1, 0)],
        relief: [arm],
      },
    },
  };
  const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 3));
  expect(clubs.ejectManager('away')).toBe(true);
  const offense: GameState = {
    ...openingState,
    inning: 8,
    bases: [null, runner.id, null],
    nextBatter: { away: 1, home: 0 },
  };
  expect(clubs.prepare(offense, true).changes).toEqual([]);
  clubs.injure(injury('away', away.startingPitcher.id, 'pitcher'));
  expect(
    clubs.prepare({ ...openingState, inning: 8, batting: 'home' }, true).changes,
  ).toContainEqual(
    expect.objectContaining({
      incomingId: arm.id,
      reason: 'injuredPitcher',
    }),
  );
  expect(clubs.fixture().away.managerAbsent).toBe(true);
});

it('holds a managerless pitcher during an inning but permits a change at the next half inning', () => {
  const home = exhibitionFixture.home;
  const arm = {
    ...home.startingPitcher,
    id: 'reliever-test',
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball', velocity: 94 }] as const,
  };
  const fixture = {
    ...exhibitionFixture,
    home: { ...home, managerAbsent: true, available: { bench: [], relief: [arm] } },
  };
  const staff = {
    ...standardV7.staff,
    manager: { ...standardV7.staff.manager, hookThreshold: 0, preservation: 0 },
  };
  const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
  clubs.prepare(openingState, true);
  for (let i = 0; i < 3; i++) clubs.settle('home', 0, true, false);
  expect(clubs.prepare({ ...openingState, outs: 1 }, true).changes).toEqual([]);
  clubs.settle('home', 0, true, true);
  clubs.prepare({ ...openingState, batting: 'home' }, true);
  expect(clubs.prepare({ ...openingState, inning: 2 }, true).changes).toMatchObject([
    { incomingId: arm.id, position: 'P' },
  ]);
});

it('follows a legal opener and later planned relief sequence without using protected or absent arms', async () => {
  const { neutralManagerTraits } = await import('#models/league/manager');
  const { managerStrategyTuning } = await import('#data/simulation/managers/strategy');
  const { standardV8 } = await import('#data/simulation/profiles/standard-v8');
  const { strategyPolicy } = await import('#simulation/decisions/managers/strategy/policy');
  const home = exhibitionFixture.home;
  const arm = (id: string) => ({
    ...home.startingPitcher,
    id,
    name: id,
    workloadRole: 'long' as const,
    repertoire: [{ kind: 'fastball' as const, velocity: 90 }] as const,
  });
  const bulk = arm('bulk'),
    finish = arm('finish'),
    guarded = { ...arm('future-starter'), rotationProtected: true };
  const strategy = {
    managerId: 'test',
    managerRevision: 0,
    traits: neutralManagerTraits,
    policy: strategyPolicy(standardV8.lineup, managerStrategyTuning),
    plan: {
      version: 1 as const,
      baseline: 'test',
      managerId: 'test',
      managerRevision: 0,
      completedGames: 0,
      lineup: [],
      rotation: [],
      nextDue: [],
      changedAt: {},
    },
    pitchingPlan: {
      version: 1 as const,
      kind: 'opener' as const,
      reason: 'rest' as const,
      dueId: 'resting',
      starterId: home.startingPitcher.id,
      openerBudget: 1,
      reliefOrder: ['absent', guarded.id, bulk.id, finish.id],
      rotationParticipants: [],
    },
  };
  const fixture = {
    ...exhibitionFixture,
    home: {
      ...home,
      managerStrategy: strategy,
      available: { bench: [], relief: [guarded, finish, bulk] },
    },
  };
  const staff = {
    ...standardV7.staff,
    manager: { ...standardV7.staff.manager, hookThreshold: 0, preservation: 0 },
  };
  const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
  expect(clubs.prepare(openingState, true).changes).toEqual([]);
  for (let i = 0; i < 3; i++) clubs.settle('home', 0, true, false);
  expect(clubs.prepare(openingState, true).changes).toContainEqual(
    expect.objectContaining({ incomingId: bulk.id, reason: 'workload' }),
  );
  for (let i = 0; i < 3; i++) clubs.settle('home', 0, true, false);
  expect(clubs.prepare(openingState, true).changes).toContainEqual(
    expect.objectContaining({ incomingId: finish.id, reason: 'workload' }),
  );
});

it('protects an active starter bid from planned relief unless the manager is Team-first', async () => {
  const { neutralManagerTraits } = await import('#models/league/manager');
  const { managerStrategyTuning } = await import('#data/simulation/managers/strategy');
  const { standardV8 } = await import('#data/simulation/profiles/standard-v8');
  const { strategyPolicy } = await import('#simulation/decisions/managers/strategy/policy');
  const { home } = exhibitionFixture;
  const arm = {
    ...home.startingPitcher,
    id: 'planned-reliever',
    workloadRole: 'long' as const,
    repertoire: [{ kind: 'fastball' as const, velocity: 90 }] as const,
  };
  const strategy = {
    managerId: 'test',
    managerRevision: 0,
    traits: neutralManagerTraits,
    policy: strategyPolicy(standardV8.lineup, managerStrategyTuning),
    plan: {
      version: 1 as const,
      baseline: 'test',
      managerId: 'test',
      managerRevision: 0,
      completedGames: 0,
      lineup: [],
      rotation: [],
      nextDue: [],
      changedAt: {},
    },
    pitchingPlan: {
      version: 1 as const,
      kind: 'opener' as const,
      reason: 'rest' as const,
      dueId: 'resting',
      starterId: home.startingPitcher.id,
      openerBudget: 1,
      reliefOrder: [arm.id],
      rotationParticipants: [],
    },
  };
  for (const [managerQuirks, expected] of [
    [[], []],
    [[{ key: 'teamFirst' as const, strength: 1 }], [arm.id]],
  ] as const) {
    const fixture = {
      ...exhibitionFixture,
      home: {
        ...home,
        managerQuirks,
        managerQuirkTuning: smallBallerTuning,
        managerStrategy: strategy,
        available: { bench: [], relief: [arm] },
      },
    };
    const clubs = createActiveClubs(fixture, standardV7.staff, createScorecard(fixture, 3));
    const state = { ...openingState, inning: 8, batting: 'away' as const };
    clubs.prepare(state, true);
    for (let count = 0; count < 3; count++) clubs.settle('home', 0, true, false);
    expect(clubs.prepare(state, true).changes.map(({ incomingId }) => incomingId)).toEqual(
      expected,
    );
  }
});

it('limits V16 safety hooks to a protected starter bid and keeps the three-batter rule', () => {
  const { home } = exhibitionFixture;
  const arm = (id: string) => ({
    ...home.startingPitcher,
    id,
    workloadRole: 'short' as const,
    repertoire: [{ kind: 'fastball' as const, velocity: 94 }] as const,
  });
  const firstReliever = arm('safety-reliever');
  const secondReliever = arm('second-safety-reliever');
  const fixture: ExhibitionFixture = {
    ...exhibitionFixture,
    home: {
      ...home,
      managerQuirks: [],
      managerQuirkTuning: standardV16.managerQuirkTuning,
      available: { bench: [], relief: [firstReliever, secondReliever] },
    },
  };
  const state = { ...openingState, inning: 9, batting: 'away' as const };
  const staff = {
    ...standardV16.staff,
    manager: { ...standardV16.staff.manager, hookThreshold: 100 },
  };
  const overwork = (team: ExhibitionTeam, inning = 9) => {
    const currentFixture = { ...fixture, home: team };
    const clubs = createActiveClubs(currentFixture, staff, createScorecard(currentFixture, 3));
    const currentState = { ...state, inning };
    for (let count = 0; count < 200; count++) clubs.settle('home', 0, false, false);
    expect(clubs.prepare(currentState, true).changes).toEqual([]);
    for (let count = 0; count < 3; count++) clubs.settle('home', 0, true, false, 'strikeout');
    return clubs.prepare(currentState, true).changes;
  };
  const clubs = createActiveClubs(fixture, staff, createScorecard(fixture, 3));
  for (let count = 0; count < 200; count++) clubs.settle('home', 0, false, false);
  expect(clubs.prepare(state, true).changes).toEqual([]);
  for (let count = 0; count < 3; count++) clubs.settle('home', 0, true, false, 'strikeout');
  const firstReliefChange = clubs.prepare(state, true).changes[0];
  expect(firstReliefChange?.reason).toBe('workload');
  expect([firstReliever.id, secondReliever.id]).toContain(firstReliefChange?.incomingId);
  for (let count = 0; count < 200; count++) clubs.settle('home', 0, false, false);
  clubs.prepare(state, true);
  for (let count = 0; count < 3; count++) clubs.settle('home', 0, true, false, 'strikeout');
  expect(clubs.prepare(state, true).changes).toEqual([]);

  expect(overwork({ ...fixture.home, managerQuirks: [{ key: 'teamFirst', strength: 1 }] })).toEqual(
    [],
  );
  expect(overwork({ ...fixture.home, managerAbsent: true })).toEqual([]);
  expect(overwork({ ...fixture.home, managerQuirkTuning: undefined })).toEqual([]);
  expect(overwork(fixture.home, 7)).toEqual([]);
});
