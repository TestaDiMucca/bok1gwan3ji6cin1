import { expect, it } from 'vitest';
import { sprayPoints } from './spray-points.ts';

it('spreads hits within their recorded bin consistently', () => {
  const points = sprayPoints('9:8', 30);
  expect(points).toEqual(sprayPoints('9:8', 30));
  expect(new Set(points.map(({ distance }) => distance)).size).toBe(30);
  expect(
    points.every(
      ({ angle, distance }) => angle >= 0 && angle < 5 && distance >= 200 && distance < 225,
    ),
  ).toBe(true);
});
