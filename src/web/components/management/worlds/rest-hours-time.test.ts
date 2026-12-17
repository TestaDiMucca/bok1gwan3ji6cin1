import { expect, it } from 'vitest';
import { shiftRestTime } from './rest-hours-time.ts';

it('converts UTC rest times to local clocks and back across midnight', () => {
  expect(shiftRestTime('06:30', -480)).toBe('22:30');
  expect(shiftRestTime('22:30', 480)).toBe('06:30');
  expect(shiftRestTime('22:30', 420)).toBe('05:30');
  expect(shiftRestTime('23:30', 345)).toBe('05:15');
  expect(shiftRestTime('05:15', -345)).toBe('23:30');
  expect(shiftRestTime(null, 480)).toBe('');
  expect(shiftRestTime('25:00', 480)).toBe('');
});
