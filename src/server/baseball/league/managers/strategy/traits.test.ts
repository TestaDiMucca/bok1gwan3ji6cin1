import { expect, it } from 'vitest';
import { managerTraitKeys } from '#models/league/manager';
import { generatedManagerTraits, validateManagerTraits } from './traits.ts';

it('generates five stable independently keyed traits and preserves explicit neutral values', () => {
  const first = generatedManagerTraits('manager-a');
  expect(first).toEqual(generatedManagerTraits('manager-a'));
  expect(first).not.toEqual(generatedManagerTraits('manager-b'));
  expect(Object.keys(first)).toEqual([...managerTraitKeys]);
  expect(Object.values(first).every((value) => value >= -1 && value <= 1)).toBe(true);
  const neutral = Object.fromEntries(managerTraitKeys.map((key) => [key, 0]));
  expect(validateManagerTraits(neutral)).toEqual(neutral);
  for (const value of [NaN, Infinity, -2, 2, undefined, '0'])
    expect(() => validateManagerTraits({ ...first, evaluation: value })).toThrow('finite');
});
