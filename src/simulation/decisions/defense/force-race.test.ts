import { expect, it, vi } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { resolveForceRace, resolveHomeForceRace, resolveSqueezeRace } from './force-race.ts';
import { forceRaceTestTuning as tuning } from './force-race.fixture.ts';
import { umpirePolicy } from '#data/simulation/umpire-policy';
import { referenceZone } from '#simulation/decisions/umpires/calls';

it('records each timed force and relay call in order', () => {
  const race = {
    umpire: {
      version: 1 as const,
      crewId: 'crew',
      chief: 'Chief',
      zone: referenceZone,
      accuracy: 1,
      priorScore: null,
      comparablePitches: 0,
    },
    policy: umpirePolicy,
    sequence: 1,
    roll: () => 1,
  };
  const result = resolveForceRace(
    { ...input, umpireRace: race },
    tuning,
    () => 1,
    () => 1,
  )!;
  expect(result.play.umpireCalls).toMatchObject([
    { kind: 'base', base: 2, runnerId: first },
    { kind: 'base', base: 1, runnerId: batter.id },
  ]);
  expect(result.play.outsRecorded).toBe(2);
});

const batter = exhibitionFixture.away.lineup[0];
const first = exhibitionFixture.away.lineup[1].id;
const input = {
  outcome: 'groundout' as const,
  contact: { x: 0, y: 0.35, kind: 'groundBall' as const, launchAngle: 0, fielder: 'SS' as const },
  context: { batterId: batter.id, bases: [first, null, null] as const, outs: 0 },
  offense: exhibitionFixture.away,
  defense: exhibitionFixture.home,
  batter,
};

it('times a bases-loaded force at home and keeps the other runners on a safe play', () => {
  const loaded = {
    ...input,
    context: { ...input.context, bases: [first, 'second', 'third'] as const },
  };
  const uncertain = { ...tuning, raceSpreadMs: 100000 };
  const out = resolveHomeForceRace(loaded, uncertain, () => 0)!;
  const safe = resolveHomeForceRace(loaded, uncertain, () => 0.99)!;
  expect(out.play).toMatchObject({
    bases: [batter.id, first, 'second'],
    outsRecorded: 1,
    scoredPlayerIds: [],
    retirements: [{ playerId: 'third', base: 4 }],
  });
  expect(out.runnerArrivalMs).toBeGreaterThan(out.homeMs);
  expect(safe.play).toMatchObject({ outsRecorded: 0, scoredPlayerIds: ['third'] });
  expect(safe.runnerArrivalMs).toBeLessThan(safe.homeMs);
  expect(resolveHomeForceRace(input, tuning, () => 0)).toBeUndefined();
});

it('awards home when an illegal block prevents a close tag', () => {
  const loaded = {
    ...input,
    context: { ...input.context, bases: [first, 'second', 'third'] as const },
  };
  const result = resolveHomeForceRace(
    loaded,
    { ...tuning, raceSpreadMs: 100000 },
    () => 0,
    undefined,
    {
      policy: { chance: 1, windowMs: 100000 },
      roll: () => 0,
    },
  );
  expect(result?.play.scoredPlayerIds).toEqual(['third']);
  expect(result?.plateBlock?.runnerId).toBe('third');
  expect(result?.play.liveBallRulings?.[0].kind).toBe('obstruction');
});

it('applies home rulings before force and tag scoring', () => {
  const umpireRace = {
    umpire: {
      version: 1 as const,
      crewId: 'crew',
      chief: 'Chief',
      zone: referenceZone,
      accuracy: 0,
      priorScore: null,
      comparablePitches: 0,
    },
    policy: { ...umpirePolicy, homeWindowMs: 1000000, homeMissChance: 1 },
    sequence: 1,
    roll: () => 0,
  };
  const force = resolveHomeForceRace(
    {
      ...input,
      umpireRace,
      context: { ...input.context, bases: [first, 'second', 'third'], outs: 2 },
    },
    tuning,
    () => 0,
  )!;
  expect(force.play.umpireCall?.ruling).not.toBe(force.play.umpireCall?.reference);
  expect(force.play.outsRecorded).toBe(force.play.umpireCall?.ruling === 'out' ? 1 : 0);
  expect(force.play.scoredPlayerIds).toEqual(
    force.play.umpireCall?.ruling === 'safe' ? ['third'] : [],
  );
  const tag = resolveSqueezeRace(
    {
      ...input,
      umpireRace,
      context: { ...input.context, bases: [null, null, 'third'] },
    },
    tuning,
    50,
  )!;
  expect(tag.play.umpireCall?.ruling).not.toBe(tag.play.umpireCall?.reference);
  expect(tag.play.outsRecorded).toBe(tag.play.umpireCall?.ruling === 'out' ? 1 : 0);
});

it('leaves legacy paths untouched and does not draw outside eligible plays', () => {
  const random = vi.fn(() => 0);
  expect(resolveForceRace(input, undefined, random, random)).toBeUndefined();
  expect(
    resolveForceRace({ ...input, context: { ...input.context, outs: 2 } }, tuning, random, random),
  ).toBeUndefined();
  expect(random).not.toHaveBeenCalled();
});

it('records safe force attempts, a single force, and a double play', () => {
  const slow = { ...tuning, reactionMs: 5000 };
  const safe = resolveForceRace(
    input,
    slow,
    () => 0.5,
    () => 0.5,
  )!;
  expect(safe.play).toMatchObject({
    outcome: 'fieldersChoice',
    outsRecorded: 0,
    bases: [batter.id, first, null],
  });
  const relaySlow = { ...tuning, relayExchangeMs: 5000 };
  expect(
    resolveForceRace(
      input,
      relaySlow,
      () => 0,
      () => 0.5,
    )!.play,
  ).toMatchObject({ outcome: 'fieldersChoice', outsRecorded: 1 });
  expect(
    resolveForceRace(
      input,
      tuning,
      () => 0,
      () => 0,
    )!.play,
  ).toMatchObject({ outcome: 'doublePlay', outsRecorded: 2 });
});

it('advances forced runners on a missed force and preserves an unforced runner', () => {
  const slow = { ...tuning, reactionMs: 5000 };
  const loaded = {
    ...input,
    context: { ...input.context, bases: [first, 'second', 'third'] as const },
  };
  expect(
    resolveForceRace(
      loaded,
      slow,
      () => 0.5,
      () => 0.5,
    )!.play,
  ).toMatchObject({ bases: [batter.id, first, 'second'], scoredPlayerIds: ['third'] });
  const corners = {
    ...input,
    context: { ...input.context, bases: [first, null, 'third'] as const },
  };
  expect(
    resolveForceRace(
      corners,
      slow,
      () => 0.5,
      () => 0.5,
    )!.play,
  ).toMatchObject({ bases: [batter.id, first, 'third'], scoredPlayerIds: [] });
});

it('reports ordered ball timings and runner arrivals consistent with sampled outcomes', () => {
  const uncertain = { ...tuning, raceSpreadMs: 100000 };
  const safe = resolveForceRace(
    input,
    uncertain,
    () => 0.99,
    () => 0,
  )!;
  expect(safe.fielding.arrivalMs).toBeGreaterThanOrEqual(safe.fielding.reactionMs);
  expect(safe.fielding.possessionMs).toBeGreaterThanOrEqual(safe.fielding.arrivalMs);
  expect(safe.fielding.releaseMs).toBeGreaterThanOrEqual(safe.fielding.possessionMs);
  expect(safe.secondMs).toBeGreaterThan(safe.fielding.releaseMs);
  expect(safe.runnerSecondMs).toBeLessThan(safe.secondMs);
  expect(safe.firstMs).toBeUndefined();
  const forceOnly = resolveForceRace(
    input,
    uncertain,
    () => 0,
    () => 0.99,
  )!;
  expect(forceOnly.runnerSecondMs).toBeGreaterThan(forceOnly.secondMs);
  expect(forceOnly.relayReleaseMs!).toBeGreaterThan(forceOnly.secondMs);
  expect(forceOnly.firstMs!).toBeGreaterThan(forceOnly.relayReleaseMs!);
  expect(forceOnly.batterFirstMs!).toBeLessThan(forceOnly.firstMs!);
  const double = resolveForceRace(
    input,
    uncertain,
    () => 0,
    () => 0,
  )!;
  expect(double.runnerSecondMs).toBeGreaterThan(double.secondMs);
  expect(double.batterFirstMs!).toBeGreaterThan(double.firstMs!);
});

it('tags a safety squeeze only when the home throw beats the runner', () => {
  const squeeze = {
    ...input,
    context: { ...input.context, bases: [null, null, 'third'] as const },
  };
  const tag = resolveSqueezeRace(squeeze, tuning, 50)!;
  expect(tag.play).toMatchObject({
    outcome: 'fieldersChoice',
    bases: [batter.id, null, null],
    outsRecorded: 1,
    retirements: [{ playerId: 'third', base: 4 }],
  });
  expect(resolveSqueezeRace(squeeze, { ...tuning, runnerMs: 1 }, 50)?.play).toMatchObject({
    outcome: 'sacrificeBunt',
    bases: [batter.id, null, null],
    outsRecorded: 0,
    scoredPlayerIds: ['third'],
  });
  expect(resolveSqueezeRace(input, tuning, 50)).toBeUndefined();
});
