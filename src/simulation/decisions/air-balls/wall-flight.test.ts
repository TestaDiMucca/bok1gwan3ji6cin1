import { expect, it } from 'vitest';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { generateWallHeights } from '#data/generation/park-wall-heights';
import type { FrozenParkContext } from '#models/park';
import { flightHeightFeet, spectatorCanReach, wallEncounter, wallRebound } from './wall-flight.ts';

const park: FrozenParkContext = {
  id: 'park',
  revision: 1,
  cityId: 'city',
  city: 'City',
  name: 'Park',
  capacity: 30000,
  tier: 'sun',
  quirks: [],
  policy: parkEffectPolicy,
  wallDistances: { leftField: 330, centerField: 400, rightField: 330 },
  wallHeights: { leftField: 10, centerField: 10, rightField: 10 },
};
const ball = { x: 0, y: 1.1, launchAngle: 30, kind: 'flyBall' } as const;

it('requires the ball to be within reach of the wall top', () => {
  expect(spectatorCanReach(1, 10, 10, 2)).toBe(true);
  expect(spectatorCanReach(2, 12, 10, 2)).toBe(false);
  expect(spectatorCanReach(-1, 10, 10, 2)).toBe(false);
});

it('generates stable independent heights within one shared wall range', () => {
  const heights = generateWallHeights('world', 'park');
  expect(generateWallHeights('world', 'park')).toEqual(heights);
  expect(generateWallHeights('other', 'park')).not.toEqual(heights);
  const values = Object.values(heights);
  expect(values.every((v) => v >= 6 && v <= 12) || values.every((v) => v >= 15 && v <= 25)).toBe(
    true,
  );
  expect(Math.abs(heights.leftField - heights.centerField)).toBeLessThanOrEqual(2);
});

it('treats the top as contact and reflects a rebound toward the field', () => {
  const wall = wallEncounter(ball, park, 3000)!;
  expect(wall.clears).toBe(true);
  const blocked = wallEncounter(
    ball,
    {
      ...park,
      wallHeights: { leftField: wall.height, centerField: wall.height, rightField: wall.height },
    },
    3000,
  )!;
  expect(blocked.clears).toBe(false);
  const rebound = wallRebound(ball, park, blocked, 3000);
  expect(rebound.point.y).toBeLessThan(blocked.point.y);
  expect(rebound.endMs).toBeGreaterThan(blocked.atMs);
  expect(flightHeightFeet(10, 0, 30)).toBe(0);
  expect(wallEncounter({ ...ball, kind: 'groundBall' }, park, 3000)).toBeUndefined();
});
