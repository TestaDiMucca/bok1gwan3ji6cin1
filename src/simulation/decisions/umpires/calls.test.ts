import { expect, it } from 'vitest';
import { umpirePolicy } from '#data/simulation/umpire-policy';
import type { FrozenUmpire, UmpireCall } from '#models/umpire';
import {
  advisedSwing,
  baseCall,
  homeCall,
  pitchCall,
  receivingAdvice,
  referenceZone,
} from './calls.ts';
import { argumentEjection, arguesCall } from './arguments.ts';
import { umpireObservations } from './observations.ts';
import { randomFor } from '#helpers/generation/selection';

const crew: FrozenUmpire = {
  version: 1,
  crewId: 'crew',
  chief: 'Chief',
  zone: referenceZone,
  accuracy: 0.7,
  priorScore: null,
  comparablePitches: 0,
};

it('keeps clear pitches reliable and bounds receiving to the edge', () => {
  const noMiss = () => 1;
  expect(pitchCall({ x: 0, y: 0 }, crew, umpirePolicy, 1, -1, noMiss).ruling).toBe('calledStrike');
  expect(pitchCall({ x: 2, y: 0 }, crew, umpirePolicy, 2, 1, noMiss).ruling).toBe('ball');
  const neutral = pitchCall({ x: 1.04, y: 0 }, crew, umpirePolicy, 3, 0, noMiss);
  const framed = pitchCall({ x: 1.04, y: 0 }, crew, umpirePolicy, 3, 1, noMiss);
  expect(neutral.ruling).toBe('ball');
  expect(framed).toMatchObject({ reference: 'ball', ruling: 'calledStrike', reason: 'framing' });
  expect(pitchCall({ x: 1.01, y: 0 }, crew, umpirePolicy, 4, 0, () => 0).ruling).toBe(
    'calledStrike',
  );
  expect(
    pitchCall({ x: 1.04, y: 0 }, { ...crew, crewId: null }, umpirePolicy, 5, 1, () => 0).ruling,
  ).toBe('ball');
});

it('compares receiving on matched marginal pitches without changing their locations', () => {
  let neutralStrikes = 0;
  let skilledStrikes = 0;
  for (let seed = 0; seed < 1000; seed++) {
    const pitch = { x: 1.05, y: 0 };
    const neutral = pitchCall(pitch, crew, umpirePolicy, seed, 0, randomFor(seed, 'receiving'));
    const skilled = pitchCall(pitch, crew, umpirePolicy, seed, 1, randomFor(seed, 'receiving'));
    expect(skilled).toMatchObject({ x: pitch.x, y: pitch.y, reference: neutral.reference });
    neutralStrikes += Number(neutral.ruling === 'calledStrike');
    skilledStrikes += Number(skilled.ruling === 'calledStrike');
  }
  expect(skilledStrikes).toBeGreaterThan(neutralStrikes);
});

it('learns only from prior edge calls and directs advice to the observed edge', () => {
  const observed = umpireObservations(undefined, umpirePolicy.edgeWidth);
  const call: UmpireCall = {
    kind: 'pitch',
    reference: 'ball',
    ruling: 'calledStrike',
    x: 1.02,
    y: 0,
    margin: -0.02,
    reason: 'accuracy',
    sequence: 1,
  };
  expect(observed.zone()).toBeUndefined();
  for (let i = 0; i < 20; i++) observed.observe({ ...call, sequence: i });
  const zone = observed.zone()!;
  expect(zone.right).toBeGreaterThan(1);
  const frozen = {
    ...crew,
    observedZone: zone,
    advice: {
      away: { batting: 1, pitching: 1, bench: 0 },
      home: { batting: 0, pitching: 0, bench: 0 },
    },
  };
  expect(receivingAdvice({ x: 1.02, y: 0 }, frozen, 'away', umpirePolicy)).toBeGreaterThan(0);
  expect(receivingAdvice({ x: -1.02, y: 0 }, frozen, 'away', umpirePolicy)).toBe(0);
  const batting = { zoneSwingRate: 0.6, chaseSwingRate: 0.3 } as Parameters<typeof advisedSwing>[0];
  const adjusted = advisedSwing(batting, { x: 1.02, y: 0 }, frozen, 'away', umpirePolicy);
  expect(adjusted.zoneSwingRate).toBeGreaterThan(batting.zoneSwingRate);
  expect(adjusted.zoneSwingRate - batting.zoneSwingRate).toBeLessThanOrEqual(
    2 * umpirePolicy.adviceLimit,
  );
  expect(advisedSwing(batting, { x: -1.02, y: 0 }, frozen, 'away', umpirePolicy)).toEqual(batting);
});

it('changes only legal close home races and retains the physical reference', () => {
  expect(homeCall('runner', 1050, 1000, crew, umpirePolicy, 1, () => 0)).toMatchObject({
    reference: 'out',
    ruling: 'safe',
    margin: 50,
  });
  expect(homeCall('runner', 950, 1000, crew, umpirePolicy, 2, () => 0)).toMatchObject({
    reference: 'safe',
    ruling: 'out',
  });
  expect(homeCall('runner', 1100, 1000, crew, umpirePolicy, 3, () => 0).ruling).toBe('out');
});

it('uses the same timing boundary for calls at each base', () => {
  const race = { umpire: crew, policy: umpirePolicy, sequence: 1, roll: () => 0 };
  for (const base of [1, 2, 3] as const) {
    expect(baseCall(base, 'runner', 1050, 1000, race)).toMatchObject({
      kind: 'base',
      base,
      reference: 'out',
      ruling: 'safe',
    });
    expect(baseCall(base, 'runner', 1100, 1000, race).ruling).toBe('out');
  }
});

it('requires a disadvantaged close call or a blatant miss for an argument', () => {
  const call: UmpireCall = {
    kind: 'pitch',
    reference: 'calledStrike',
    ruling: 'calledStrike',
    x: 0.95,
    y: 0,
    margin: 0.05,
    reason: 'zone',
    sequence: 1,
  };
  const hothead = { quirks: [{ key: 'hothead' as const, strength: 1 }] };
  expect(arguesCall(call, hothead, crew, umpirePolicy, () => 0)).toBe(true);
  expect(arguesCall({ ...call, margin: 0.7 }, hothead, crew, umpirePolicy, () => 0)).toBe(false);
  const miss = { ...call, margin: 0.4, ruling: 'ball' as const };
  expect(arguesCall(miss, { traits: { composure: -0.8 } }, crew, umpirePolicy, () => 0)).toBe(true);
  expect(arguesCall(miss, {}, crew, umpirePolicy, () => 0)).toBe(false);
  expect(argumentEjection(umpirePolicy, 1, () => 1)).toBe(false);
  const threshold = umpirePolicy.ejectionChance * (1 - umpirePolicy.adviceLimit / 2);
  expect(argumentEjection(umpirePolicy, 0, () => threshold)).toBe(true);
  expect(argumentEjection(umpirePolicy, 1, () => threshold)).toBe(false);
});

it('leaves swing tuning unchanged without prior observations', () => {
  const batting = { zoneSwingRate: 0.6, chaseSwingRate: 0.3 } as Parameters<typeof advisedSwing>[0];
  expect(advisedSwing(batting, { x: 1, y: 0 }, crew, 'away', umpirePolicy)).toBe(batting);
});
