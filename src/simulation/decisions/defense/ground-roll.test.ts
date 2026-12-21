import { expect, it } from 'vitest';
import { groundRollTime } from './range-fielding.ts';

it('uses the same decelerating clock for ground interception and boundary crossing', () => {
  expect(groundRollTime(1000, 0)).toBe(0);
  expect(groundRollTime(1000, 0.75)).toBe(500);
  expect(groundRollTime(1000, 1)).toBe(1000);
  expect(groundRollTime(1000, 2)).toBe(1000);
});
