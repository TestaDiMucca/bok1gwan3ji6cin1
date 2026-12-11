import { expect, it } from 'vitest';
import {
  isEligibleIsles,
  normalizeSeasonOptions,
  seasonPresetOptions,
} from './league-season-eligibility.ts';

it('allows Short and Quarter only for standalone 4–6 club Isles', () => {
  expect(isEligibleIsles([4])).toBe(true);
  expect(isEligibleIsles([5])).toBe(true);
  expect(isEligibleIsles([6])).toBe(true);
  expect(seasonPresetOptions([5], false)).toEqual(['full', 'short', 'quarter']);
  expect(seasonPresetOptions([5], true)).toEqual(['full']);
  expect(seasonPresetOptions([5, 5], false)).toEqual(['full']);
  expect(seasonPresetOptions([10], false)).toEqual(['full']);
});

it('normalizes options that become incompatible with an Isle league', () => {
  expect(normalizeSeasonOptions([7], 'quarter', 'monthly', false)).toEqual({
    preset: 'full',
    mode: 'monthly',
  });
  expect(normalizeSeasonOptions([5], 'quarter', 'real-time', false)).toEqual({
    preset: 'quarter',
    mode: 'constant',
  });
});
