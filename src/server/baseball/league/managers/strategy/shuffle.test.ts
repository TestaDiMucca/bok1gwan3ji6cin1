import { expect, it } from 'vitest';
import { standardV14 } from '#data/simulation/profiles/slice1/standard-v14';
import { neutralManagerTraits } from '#models/league/manager';
import type { FrozenManagerStrategy, PitchingEvidence } from '#models/league/manager-strategy';
import { strategyPolicy } from '#simulation/decisions/managers/strategy/policy';
import { rotationValue } from './shuffle.ts';

const outing = { batters: 30, outs: 20, walks: 3, pitches: 85 };
const evidence = (runs: number, strikeouts: number, homeRuns: number): PitchingEvidence => ({
  starts: 3,
  batters: 90,
  outs: 60,
  runs,
  walks: 9,
  strikeouts,
  homeRuns,
  pitches: 255,
  recent: Array.from({ length: 3 }, () => ({
    ...outing,
    runs: runs / 3,
    strikeouts: strikeouts / 3,
    homeRuns: homeRuns / 3,
  })),
});
// "stingy" allows few runs with few strikeouts; "flashy" strikes out many but allows more runs.
const strategy: FrozenManagerStrategy = {
  managerId: 'manager',
  managerRevision: 0,
  traits: neutralManagerTraits,
  policy: strategyPolicy(standardV14.lineup, standardV14.managerStrategy),
  pitcherQuality: { stingy: 0.68, flashy: 0.68 },
  plan: {
    version: 1,
    baseline: 'test',
    managerId: 'manager',
    managerRevision: 0,
    completedGames: 15,
    lineup: [],
    rotation: ['stingy', 'flashy'],
    nextDue: ['stingy', 'flashy'],
    changedAt: {},
    pitchingEvidence: { stingy: evidence(6, 5, 3), flashy: evidence(13, 40, 0) },
  },
};
const gap = (value: (id: string) => number) => value('stingy') - value('flashy');

it('weighs runs allowed more heavily for Team-first managers', () => {
  const neutral = rotationValue(strategy, undefined, {});
  const teamFirst = rotationValue(strategy, [{ key: 'teamFirst', strength: 1 }], {});
  expect(gap(teamFirst)).toBeGreaterThan(gap(neutral));
});

it('uses the pitching scout percentile for Well-researched managers and falls back without one', () => {
  const quirks = [{ key: 'wellResearched' as const, strength: 1 }];
  const plain = rotationValue(strategy, quirks, {});
  const scouted = rotationValue(strategy, quirks, { stingy: 5, flashy: 95 });
  expect(gap(scouted)).toBeLessThan(gap(plain));
  expect(rotationValue(strategy, undefined, { stingy: 5, flashy: 95 })('flashy')).toBe(
    plain('flashy'),
  );
});
