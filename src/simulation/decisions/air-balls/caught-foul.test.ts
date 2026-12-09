import { expect, it, vi } from 'vitest';
import { caughtFoul } from './caught-foul.ts';

it('uses the independent draw only for enabled fouls and records a fielder in foul territory', () => {
  const random = vi.fn(() => 0.2);
  expect(caughtFoul('foul', undefined, random)).toBeUndefined();
  expect(caughtFoul('inPlay', 1, random)).toBeUndefined();
  expect(random).not.toHaveBeenCalled();
  expect(caughtFoul('foul', 0.1, random)).toBeUndefined();
  expect(caughtFoul('foul', 1, random)).toMatchObject({ kind: 'popup', fielder: 'C' });
  expect(random).toHaveBeenCalledTimes(3);
});
