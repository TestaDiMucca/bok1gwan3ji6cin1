import { expect, it, vi } from 'vitest';
import type { BattedBall } from '#models/game-result';
import { attemptTriplePlay } from './triple-play.ts';

it('attempts a triple play only on an eligible ground ball when the frozen option is enabled', () => {
  const ground: BattedBall = { x: 0, y: 0.3, kind: 'groundBall', launchAngle: -5 };
  const context = { batterId: 'batter', bases: ['first', 'second', null] as const, outs: 0 };
  const random = vi.fn(() => 0.25);
  expect(attemptTriplePlay('groundout', ground, context, undefined, random)).toBe(false);
  expect(attemptTriplePlay('groundout', ground, { ...context, outs: 1 }, 1, random)).toBe(false);
  expect(
    attemptTriplePlay('groundout', ground, { ...context, bases: ['first', null, null] }, 1, random),
  ).toBe(false);
  expect(attemptTriplePlay('flyout', ground, context, 1, random)).toBe(false);
  expect(random).not.toHaveBeenCalled();
  expect(attemptTriplePlay('groundout', ground, context, 0.5, random)).toBe(true);
  expect(attemptTriplePlay('groundout', ground, context, 0.1, random)).toBe(false);
});
