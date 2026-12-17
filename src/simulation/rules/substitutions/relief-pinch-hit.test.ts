import { expect, it } from 'vitest';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { standardV17 } from '#data/simulation/profiles/slice1/standard-v17';
import { neutralManagerTraits } from '#models/league/manager';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { LineupPlayer, Position } from '#models/exhibition';
import type { StaffTuning } from '#simulation/models/manager-policy';
import { managerStrategyTuning } from '#data/simulation/managers/strategy';
import { strategyPolicy } from '#simulation/decisions/managers/strategy/policy';
import { doubleSwitch } from '#simulation/decisions/managers/non-dh-manager';
import { createScorecard } from '#simulation/scoring/score-game';
import { activeFielders, createActiveClubs } from './active-clubs.ts';
import { openingState } from '#simulation/rules/game-flow';
import { randomFor } from '#helpers/generation/selection';

const pitcherSlot = 8;
const switchSlot = 5;

function reliefPitcher(id: string, role: 'short' | 'starter', familiarity: number, rating: number) {
  return {
    ...exhibitionFixture.away.startingPitcher,
    id,
    workloadRole: role,
    pitcherBattingFamiliarity: familiarity,
    pitchingProfile: { command: rating, whiff: rating },
    repertoire: [{ kind: 'fastball' as const, velocity: 94 }] as const,
  };
}

function pinchHitter(position: Position): LineupPlayer {
  const original = nonDhLineup()[switchSlot];
  return {
    ...original,
    id: 'pinch-hitter',
    position: 'DH',
    secondaryPositions: [position],
    battingProfile: { contact: 1, power: 1 },
  };
}

function nonDhLineup(): LineupPlayer[] {
  return [
    ...exhibitionFixture.away.lineup.filter(({ position }) => position !== 'DH'),
    { ...exhibitionFixture.away.startingPitcher, position: 'P' },
  ];
}

function prepareReliefPitcher({
  bench = [],
  profile = standardV16.staff,
  inning = 8,
  tied = false,
  passive = false,
  candidateFamiliarity = 0.8,
  adaptability,
  seed = 814,
}: {
  readonly bench?: readonly LineupPlayer[];
  readonly profile?: StaffTuning;
  readonly inning?: number;
  readonly tied?: boolean;
  readonly passive?: boolean;
  readonly candidateFamiliarity?: number;
  readonly adaptability?: number;
  readonly seed?: number;
} = {}) {
  const { away } = exhibitionFixture;
  const lineup = nonDhLineup();
  const activeRelief = reliefPitcher('active-relief', 'short', 0.1, 1);
  const experiencedRelief = reliefPitcher(
    'experienced-relief',
    'starter',
    candidateFamiliarity,
    -1,
  );
  const team = {
    ...away,
    lineup,
    available: { bench, relief: [activeRelief, experiencedRelief] },
    ...(passive && { managerQuirks: [{ key: 'passive' as const, strength: 1 }] }),
    ...(adaptability !== undefined && {
      managerStrategy: {
        managerId: 'test-manager',
        managerRevision: 0,
        traits: { ...neutralManagerTraits, adaptability },
        policy: strategyPolicy(standardV16.lineup, managerStrategyTuning, {
          ...neutralManagerTraits,
          adaptability,
        }),
        plan: {
          version: 1 as const,
          baseline: 'test',
          managerId: 'test-manager',
          managerRevision: 0,
          completedGames: 0,
          lineup: [],
          rotation: [],
          nextDue: [],
          changedAt: {},
        },
      },
    }),
  };
  const fixture = {
    ...exhibitionFixture,
    seed,
    rules: { ...exhibitionFixture.rules, designatedHitter: false },
    away: team,
  };
  const tuning = {
    ...profile,
    manager: { ...profile.manager, hookThreshold: -10, pinchHitThreshold: 10, preservation: 0 },
  };
  const score = createScorecard(fixture, 3);
  const clubs = createActiveClubs(fixture, tuning, score);
  for (let count = 0; count < 3; count++) clubs.settle('away', 0, true, false);
  clubs.prepare(
    {
      ...openingState,
      inning,
      batting: 'home',
      runs: { away: 0, home: tied ? 0 : 1 },
    },
    true,
  );
  for (let count = 0; count < 3; count++) clubs.settle('away', 0, true, false);

  const state = {
    ...openingState,
    inning,
    batting: 'away' as const,
    runs: { away: 0, home: tied ? 0 : 1 },
    nextBatter: { away: pitcherSlot, home: 0 },
  };
  return { clubs, fixture, score, state, lineup };
}

it('favors the bench hitter and uses a legal double switch for a relief pitcher', () => {
  const lineup = nonDhLineup();
  const position = lineup[switchSlot].position;
  if (position === 'P' || position === 'DH') throw new Error('Expected a fielding position.');
  const hitter = pinchHitter(position);
  const scenario = prepareReliefPitcher({ bench: [hitter], profile: standardV17.staff });

  const atBat = scenario.clubs.prepare(scenario.state, true);
  expect(atBat.changes).toContainEqual(
    expect.objectContaining({ incomingId: hitter.id, position: 'PH', reason: 'pinchHit' }),
  );
  expect(
    scenario.score.boxScore().away.battingOrder?.find(({ playerId }) => playerId === hitter.id)
      ?.roles,
  ).not.toContain('DH');

  const defense = scenario.clubs.prepare(
    { ...scenario.state, batting: 'home', nextBatter: { away: 0, home: 0 } },
    true,
  );
  expect(defense.changes.filter(({ reason }) => reason === 'doubleSwitch')).toHaveLength(2);
  const result = scenario.clubs.fixture().away;
  expect(result.lineup[pitcherSlot]).toMatchObject({ id: hitter.id, position });
  expect(result.lineup[switchSlot]).toMatchObject({
    id: 'experienced-relief',
    position: 'P',
  });
  expect(new Set(Object.values(activeFielders(result))).size).toBe(9);
});

it.each([
  { lead: 0, blowoutMargin: 8, doubleSwitch: true },
  { lead: 7, blowoutMargin: 8, doubleSwitch: true },
  { lead: -7, blowoutMargin: 8, doubleSwitch: true },
  { lead: 8, blowoutMargin: 8, doubleSwitch: false },
  { lead: -8, blowoutMargin: 8, doubleSwitch: false },
  { lead: 3, blowoutMargin: 4, doubleSwitch: true },
  { lead: -3, blowoutMargin: 4, doubleSwitch: true },
  { lead: 4, blowoutMargin: 4, doubleSwitch: false },
  { lead: -4, blowoutMargin: 4, doubleSwitch: false },
])(
  'uses the game blowout margin at a score difference of $lead runs',
  ({ lead, blowoutMargin, doubleSwitch: shouldSwitch }) => {
    const position = nonDhLineup()[switchSlot].position;
    if (position === 'P' || position === 'DH') throw new Error('Expected a fielding position.');
    const policy = standardV17.staff.substitutions;
    if (!policy) throw new Error('Expected substitution policy.');
    const decision = doubleSwitch(
      {
        lineup: nonDhLineup(),
        bench: [pinchHitter(position)],
        pitcherSlot,
        due: pitcherSlot,
        lead,
        arm: reliefPitcher('test-arm', 'starter', 0.8, -1),
        blowoutMargin,
      },
      policy,
    );

    expect(decision !== undefined).toBe(shouldSwitch);
  },
);

it('does not double switch when no bench fielder can replace a player', () => {
  const policy = standardV17.staff.substitutions;
  if (!policy) throw new Error('Expected substitution policy.');
  const decision = doubleSwitch(
    {
      lineup: nonDhLineup(),
      bench: [],
      pitcherSlot,
      due: pitcherSlot,
      lead: 0,
      arm: reliefPitcher('test-arm', 'starter', 0.8, -1),
      blowoutMargin: 8,
    },
    policy,
  );

  expect(decision).toBeUndefined();
});

it('makes adaptable managers more likely to pinch hit and double switch for a relief pitcher', () => {
  const position = nonDhLineup()[switchSlot].position;
  if (position === 'P' || position === 'DH') throw new Error('Expected a fielding position.');
  const hitter = pinchHitter(position);
  const nonDhPolicy = standardV16.staff.substitutions?.nonDh;
  if (!nonDhPolicy) throw new Error('Expected non-DH substitution policy.');
  const profile: StaffTuning = {
    ...standardV16.staff,
    substitutions: {
      ...standardV16.staff.substitutions!,
      nonDh: { ...nonDhPolicy, reliefPinchHitPreference: false },
    },
  };
  const outcome = (seed: number, adaptability: number) => {
    const scenario = prepareReliefPitcher({ bench: [hitter], profile, seed, adaptability });
    const batting = scenario.clubs.prepare(scenario.state, true);
    const defense = scenario.clubs.prepare(
      { ...scenario.state, batting: 'home', nextBatter: { away: 0, home: 0 } },
      true,
    );
    return {
      pinchHit: batting.changes.some(({ reason }) => reason === 'pinchHit'),
      doubleSwitches: defense.changes.filter(({ reason }) => reason === 'doubleSwitch').length,
    };
  };
  const key = 'manager/relief-pinch-hit-action-v1/8/away/active-relief/pinch-hitter/5/omar-aziz';
  const noActionSeed = Array.from({ length: 100 }, (_, seed) => seed).find(
    (seed) => !outcome(seed, -1).pinchHit,
  );
  const actionSeed = Array.from({ length: 100 }, (_, seed) => seed).find(
    (seed) => randomFor(seed, key)() >= 0.5,
  );
  if (noActionSeed === undefined || actionSeed === undefined)
    throw new Error('Expected seeds for both adaptive pinch-hit outcomes.');

  expect(outcome(noActionSeed, -1)).toEqual({ pinchHit: false, doubleSwitches: 0 });
  expect(outcome(noActionSeed, 1)).toEqual({ pinchHit: true, doubleSwitches: 2 });
  expect(outcome(actionSeed, 0)).toEqual({ pinchHit: false, doubleSwitches: 0 });
  expect(outcome(actionSeed, 1)).toEqual({ pinchHit: true, doubleSwitches: 2 });
});

it('uses an experienced pitcher when the bench is empty and does not use an inexperienced one', () => {
  const experienced = prepareReliefPitcher();
  expect(
    experienced.clubs
      .prepare(experienced.state, true)
      .changes.map(({ incomingId, position }) => ({ incomingId, position })),
  ).toContainEqual({ incomingId: 'experienced-relief', position: 'PH' });
  experienced.clubs.prepare(
    { ...experienced.state, batting: 'home', nextBatter: { away: 0, home: 0 } },
    true,
  );
  expect(experienced.clubs.pitcherId('away')).toBe('experienced-relief');

  const inexperienced = prepareReliefPitcher({ candidateFamiliarity: 0.15 });
  expect(inexperienced.clubs.prepare(inexperienced.state, true).changes).toEqual([]);
});

it('opts out of a tied ninth-inning pinch hit but preserves passive-manager behavior', () => {
  const modern = prepareReliefPitcher({
    bench: [pinchHitter(nonDhLineup()[switchSlot].position as Position)],
    inning: 9,
    tied: true,
    profile: {
      ...standardV16.staff,
      manager: { ...standardV16.staff.manager, pinchHitThreshold: -10 },
    },
  });
  expect(modern.clubs.prepare(modern.state, true).changes).toEqual([]);

  const passiveProfile = {
    ...standardV16.staff,
    manager: { ...standardV16.staff.manager, pinchHitThreshold: -10 },
  };
  const legacy = prepareReliefPitcher({
    bench: [pinchHitter(nonDhLineup()[switchSlot].position as Position)],
    inning: 9,
    tied: true,
    passive: true,
    profile: passiveProfile,
  });
  const unchanged = prepareReliefPitcher({
    bench: [pinchHitter(nonDhLineup()[switchSlot].position as Position)],
    inning: 9,
    tied: true,
    passive: true,
    profile: {
      ...standardV16.staff,
      manager: { ...standardV16.staff.manager, pinchHitThreshold: -10 },
    },
  });
  expect(legacy.clubs.prepare(legacy.state, true).changes).toEqual(
    unchanged.clubs.prepare(unchanged.state, true).changes,
  );
});
