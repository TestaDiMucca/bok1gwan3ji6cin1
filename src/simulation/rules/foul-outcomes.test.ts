import { expect, it, vi } from 'vitest';
import { advanceCount } from './count.ts';
import { foulOutcome } from './foul-outcomes.ts';
import { caughtFoul } from '#simulation/decisions/air-balls/caught-foul';

it('keeps ordinary two-strike fouls alive at bat and ends an uncaught foul bunt', () => {
  const count = { balls: 2, strikes: 2 };
  expect(advanceCount(count, 'foul')).toEqual({ count });
  expect(advanceCount(count, 'foulBunt')).toEqual({ result: 'strikeout' });
  expect(advanceCount(count, 'foulTip')).toEqual({ result: 'strikeout' });
  expect(advanceCount({ balls: 1, strikes: 1 }, 'foulBunt')).toEqual({
    count: { balls: 1, strikes: 2 },
  });
});

it('classifies only enabled fouls and gives a caught bunt its catch', () => {
  const random = vi.fn(() => 0);
  expect(foulOutcome('foul', true, undefined, random)).toBe('foul');
  const rules = { tipChance: 1, twoStrikeBuntScale: 1 };
  expect(foulOutcome('foul', true, rules, random)).toBe('foulBunt');
  expect(random).not.toHaveBeenCalled();
  expect(foulOutcome('foul', false, rules, random)).toBe('foulTip');
  expect(caughtFoul('foulBunt', 1, random)).toBeDefined();
  expect(caughtFoul('foulTip', 1, random)).toBeUndefined();
});
