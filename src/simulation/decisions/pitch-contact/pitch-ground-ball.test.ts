import { expect, it } from 'vitest';
import { pitchTypes } from '#models/pitch-types';
import { selectFairBall } from './fair-ball.ts';

it('tilts sinker outs toward ground balls without changing the hit share', () => {
  const weights = [
    ['groundout', 0.4],
    ['flyout', 0.3],
    ['single', 0.3],
  ] as const;
  const sinker = { power: 0, groundBall: pitchTypes.sinker.groundBall ?? 0 };
  expect(selectFairBall(weights, () => 0.41)).toBe('flyout');
  expect(selectFairBall(weights, () => 0.41, sinker)).toBe('groundout');
  expect(selectFairBall(weights, () => 0.7, sinker)).toBe('single');
  expect(selectFairBall(weights, () => 0.8, { power: 0, groundBall: 0 })).toBe('single');
});
