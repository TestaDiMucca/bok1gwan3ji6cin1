import { expect, it } from 'vitest';
import { advanceReadiness, projectGameSkills, type ReadinessState } from './policy.ts';
import { actualExposures } from './exposure.ts';
import type { GameResult } from '#models/game-result';

const state: ReadinessState = {
  potential: 1,
  readiness: -0.4,
  peak: -0.4,
  policyVersion: 1,
  revision: 0,
};
it('uses personal targets, trait rates, and capped exposure without mutation', () => {
  expect(advanceReadiness(state, 0, 'moon', {})).toEqual(state);
  expect(advanceReadiness(state, 1, 'moon', {}).readiness).toBeCloseTo(-0.39);
  expect(advanceReadiness(state, 10, 'moon', {})).toEqual(advanceReadiness(state, 1, 'moon', {}));
  expect(advanceReadiness(state, 1, 'moon', { reads: 1, composure: 1 }).readiness).toBeCloseTo(
    -0.385,
  );
  expect(advanceReadiness({ ...state, potential: 0 }, 1, 'moon', {})).toEqual({
    ...state,
    potential: 0,
  });
  let growing = state;
  for (let i = 0; i < 1000; i++) growing = advanceReadiness(growing, 1, 'moon', {});
  expect(growing.readiness).toBeGreaterThan(0);
  expect(growing.readiness).toBeLessThanOrEqual(0.1);
  expect(state.readiness).toBe(-0.4);
});
it('pulls readiness downward and recovers through the full gap, stopping at the old peak', () => {
  const ready = { ...state, readiness: 0.2, peak: 0.2 };
  expect(advanceReadiness(ready, 1, 'scrub', {}).readiness).toBeCloseTo(0.198);
  expect(advanceReadiness(ready, 1, 'scrub', { reads: 1, composure: 1 }).readiness).toBeCloseTo(
    0.199,
  );
  const recovering = { ...state, readiness: -0.01, peak: 0 };
  const atPeak = advanceReadiness(recovering, 1, 'sun', {});
  expect(atPeak.readiness).toBe(0);
  expect(advanceReadiness(atPeak, 1, 'sun', {}).readiness).toBeCloseTo(0.01);
  expect(
    advanceReadiness({ ...state, readiness: 10, peak: 10, potential: 10 }, 1, 'sun', {}),
  ).toMatchObject({ potential: 1, readiness: 0.25, peak: 0.25 });
});
it('projects each native and secondary skill exactly once in copied profiles', () => {
  const base = {
    id: 'two-way',
    name: 'A',
    traits: { reads: 0.4 },
    battingProfile: { contact: 0.9, boxSetup: 1.1 },
    pitchingProfile: { command: 0.2, pitchPace: 1.2, groundBallTendency: 0.7 },
    twoWay: {
      role: 'pitcher',
      pitchingProfile: { command: 0.2 },
      repertoire: [{ kind: 'fastball', velocity: 95 }],
    },
  } as const;
  const copy = projectGameSkills(base, 0.25);
  expect(copy).toMatchObject({
    battingProfile: { contact: 1, zoneCoverage: 0.25, power: 0.25, boxSetup: 1.1 },
    pitchingProfile: { command: 0.45, pitchPace: 1.2, groundBallTendency: 0.7 },
    twoWay: { pitchingProfile: { command: 0.45 } },
  });
  expect(copy.traits).toEqual(base.traits);
  expect(copy.twoWay.repertoire).toEqual(base.twoWay.repertoire);
  expect(base.twoWay.pitchingProfile.command).toBe(0.2);
  expect(projectGameSkills(base, 0.25)).toEqual(copy);
});
it('credits recorded PA, positional outs, pitching and runners once; ignores unused and forfeits', () => {
  const box = {
    batting: [
      { playerId: 'two', atBats: 0, walks: 0 },
      { playerId: 'unused', atBats: 0 },
    ],
    details: { batting: { two: { plateAppearances: 2 } } },
    pitchingAppearances: [{ playerId: 'two', outs: 3 }],
    fielding: [
      { playerId: 'two', outs: 9 },
      { playerId: 'two', outs: 9 },
    ],
    battingOrder: [
      { playerId: 'runner', roles: ['PR'] },
      { playerId: 'unused', roles: ['PH'] },
    ],
  };
  const result = {
    away: box,
    home: { batting: [] },
    plays: [],
    runnerPlays: [{ runnerId: 'actual-runner' }],
  } as unknown as GameResult;
  expect(Object.fromEntries(actualExposures(result))).toEqual({
    two: 2 / 3,
    runner: 0.25,
    'actual-runner': 0.25,
  });
  expect(
    actualExposures({
      ...result,
      forfeit: { stage: 'pregame', countsStats: false, losingSide: 'away', inning: 1 },
    }).size,
  ).toBe(0);
});

it('projects omitted pitcher batting skills and credits old scorer pitching and recorded defense', () => {
  const pitcher = { id: 'arm', name: 'Arm', pitchingProfile: { command: 0 } };
  expect(projectGameSkills(pitcher, -0.4)).toMatchObject({
    battingProfile: { contact: -0.4, power: -0.4, zoneCoverage: -0.4 },
  });
  const fixture = {
    away: {
      startingPitcher: pitcher,
      lineup: [
        { id: 'fielder', position: 'C' },
        { id: 'dh', position: 'DH' },
      ],
    },
    home: { startingPitcher: { id: 'other' }, lineup: [] },
  } as unknown as import('#models/exhibition').ExhibitionFixture;
  const result = {
    away: { batting: [], pitching: { outs: 3 } },
    home: { batting: [], pitching: { outs: 0 } },
    plays: [],
  } as unknown as GameResult;
  const events = [
    { batting: 'home', play: { outsRecorded: 3 } },
  ] as unknown as import('#models/game-result').GamePitchEvent[];
  expect(Object.fromEntries(actualExposures(result, fixture, events))).toEqual({
    arm: 1 / 3,
    fielder: 1 / 9,
  });
  expect(actualExposures(result, fixture).get('arm')).toBe(1 / 3);
});

it('credits automatic outs to the defending pitcher without defensive exposure', () => {
  const pitcher = { id: 'arm', name: 'Arm', pitchingProfile: { command: 0 } };
  const fixture = {
    away: { startingPitcher: { id: 'away-arm' }, lineup: [] },
    home: { startingPitcher: pitcher, lineup: [{ id: 'fielder', position: 'C' }] },
  } as unknown as import('#models/exhibition').ExhibitionFixture;
  const result = {
    away: { batting: [], pitching: { outs: 0 } },
    home: { batting: [], pitching: { outs: 1 } },
    plays: [],
  } as unknown as GameResult;
  const event = {
    type: 'automaticOut',
    sequence: 1,
    batting: 'away',
    inning: 1,
    slot: 0,
    pitcherId: 'arm',
    afterPlateAppearances: 0,
    fielders: { C: 'fielder' },
  } as const;

  expect(Object.fromEntries(actualExposures(result, fixture, [event]))).toEqual({ arm: 1 / 9 });
});

it('credits incident-only runners without counting batter actions or duplicating existing exposure', () => {
  const result = {
    away: {
      batting: [{ playerId: 'regular' }],
      details: { batting: { regular: { plateAppearances: 2 } } },
    },
    home: { batting: [] },
    plays: [],
    incidents: [
      { kind: 'balk', actions: [{ type: 'advance', runnerId: 'automatic', from: 3, to: 4 }] },
      { kind: 'pickoff', actions: [{ type: 'out', runnerId: 'picked-off', from: 1, at: 1 }] },
      { kind: 'wildPitch', actions: [{ type: 'advance', runnerId: 'regular', from: 2, to: 3 }] },
      {
        kind: 'uncaughtThirdStrike',
        actions: [
          { type: 'advance', runnerId: 'batter-only', from: 0, to: 1 },
          { type: 'out', runnerId: 'retired-batter', from: 0, at: 1 },
        ],
      },
    ],
  } as unknown as GameResult;
  expect(Object.fromEntries(actualExposures(result))).toEqual({
    regular: 0.5,
    automatic: 0.25,
    'picked-off': 0.25,
  });
  expect(
    actualExposures({
      ...result,
      forfeit: { stage: 'pregame', countsStats: false, losingSide: 'away', inning: 1 },
    }).size,
  ).toBe(0);
});

it('boosts positive recovery only and respects the existing peak', () => {
  const normal = advanceReadiness(state, 1, 'moon', {});
  const coached = advanceReadiness(state, 1, 'moon', {}, undefined, 0, undefined, 1);
  expect(coached.readiness - state.readiness).toBeCloseTo(
    1.15 * (normal.readiness - state.readiness),
  );
  const high = { ...state, readiness: 0.8, peak: 0.8 };
  expect(advanceReadiness(high, 1, 'moon', {}, undefined, 0, undefined, 1)).toEqual(
    advanceReadiness(high, 1, 'moon', {}),
  );
  const recovering = { ...state, peak: -0.395 };
  expect(
    advanceReadiness(recovering, 1, 'moon', {}, undefined, 0, undefined, 1).readiness,
  ).toBeLessThanOrEqual(recovering.peak);
});
