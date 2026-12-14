import { expect, it } from 'vitest';
import { normalizedPerformance, projectedRoleRating } from './projection.ts';

it('normalizes batting and pitching evidence on role-specific scales', () => {
  expect(normalizedPerformance('batter', 0.1)).toBe(0.5);
  expect(normalizedPerformance('pitcher', 1)).toBe(0.5);
  expect(normalizedPerformance('pitcher', -1)).toBe(-0.5);
});

it('blends complete performance toward ability with sample confidence', () => {
  const lowSample = projectedRoleRating('batter', 0.5, 0.1, 120);
  const highSample = projectedRoleRating('batter', 0.5, 0.1, 480);
  expect(highSample).toBeGreaterThan(lowSample);
  expect(projectedRoleRating('batter', 0.5, -0.1, 480)).toBeLessThan(0.5);
  expect(projectedRoleRating('batter', 0.8, -0.2, 480)).toBeLessThan(0.8);
  expect(projectedRoleRating('batter', 0.3, 0.2, 480)).toBeGreaterThan(0.3);
  expect(projectedRoleRating('batter', 0.3, 0, 480)).toBe(0.3);
});

it('leaves missing evidence at the effective role rating and bounds projections', () => {
  expect(projectedRoleRating('pitcher', 0.72, null, 0)).toBe(0.72);
  expect(projectedRoleRating('batter', 0.99, 1, 10_000)).toBe(1);
  expect(projectedRoleRating('batter', -0.99, -1, 10_000)).toBe(-1);
  expect(normalizedPerformance('batter', null)).toBeNull();
});
