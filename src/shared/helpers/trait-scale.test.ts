import { expect, it } from 'vitest';
import { traitRating, traitScore } from './trait-scale.ts';

it('maps both ends of the trait scale and keeps five neutral', () => {
  expect([-1, -0.5, 0, 0.5, 1].map(traitScore)).toEqual([1, 3, 5, 7.5, 10]);
  expect([1, 3, 5, 7.5, 10].map((score) => traitRating(score, 0))).toEqual([-1, -0.5, 0, 0.5, 1]);
  expect(traitScore(undefined)).toBe(5);
  expect(traitRating(5, undefined)).toBeUndefined();
  expect(traitRating(5, -0.25)).toBe(0);
});

it('keeps an untouched legacy trait exact even when displayed with less precision', () => {
  const original = 0.026789;
  expect(traitRating(traitScore(original), original)).toBe(original);
});
