import { describe, expect, it } from 'vitest';
import type { FrozenParkContext } from '#models/park';
import { startingFieldCoordinates } from '#helpers/field-layout';
import {
  modeledContactDistanceFeet,
  neutralParkWalls,
  parkFielderPoint,
  parkWallRadius,
  wallDistanceFeet,
} from './geometry.ts';

const park = (wallDistances = neutralParkWalls): FrozenParkContext => ({
  id: 'park',
  revision: 1,
  cityId: 'city',
  city: 'City',
  name: 'Park',
  capacity: 30000,
  tier: 'earth',
  wallDistances,
  quirks: [],
  policy: {
    version: 1,
    neutralWalls: neutralParkWalls,
    directionalWallCutoff: 0.28,
    suppressedWeatherModifiers: [],
    passionateFansContactScale: 1,
    maximumContactScale: 4,
  },
});

describe('directional park geometry', () => {
  it('keeps outfielders inside a 250-foot park without moving the infield or neutral starts', () => {
    const compact = park({ leftField: 250, centerField: 250, rightField: 250 });
    for (const position of ['LF', 'CF', 'RF'] as const) {
      const point = parkFielderPoint(position, compact);
      expect(Math.hypot(point.x, point.y)).toBeCloseTo(parkWallRadius(compact, point) * 0.9);
      expect(modeledContactDistanceFeet(point, compact)).toBeCloseTo(225);
      expect(parkFielderPoint(position, park())).toBe(startingFieldCoordinates[position]);
      expect(parkFielderPoint(position)).toBe(startingFieldCoordinates[position]);
    }
    for (const position of ['P', 'C', '1B', '2B', '3B', 'SS'] as const) {
      expect(parkFielderPoint(position, compact)).toBe(startingFieldCoordinates[position]);
    }
  });

  it('interpolates the foul poles, gaps, and center continuously', () => {
    const walls = { leftField: 300, centerField: 400, rightField: 350 };
    expect(wallDistanceFeet(walls, { x: -1, y: 1 })).toBe(300);
    expect(wallDistanceFeet(walls, { x: 0, y: 1 })).toBe(400);
    expect(wallDistanceFeet(walls, { x: 1, y: 1 })).toBe(350);
    expect(wallDistanceFeet(walls, { x: -Math.tan(Math.PI / 8), y: 1 })).toBeCloseTo(370.710678);
    expect(wallDistanceFeet(walls, { x: Math.tan(Math.PI / 8), y: 1 })).toBeCloseTo(385.355339);
    expect(wallDistanceFeet(walls, { x: 0.28 - 0.000001, y: 1 })).toBeCloseTo(
      wallDistanceFeet(walls, { x: 0.28 + 0.000001, y: 1 }),
      3,
    );
  });

  it('keeps a uniform distance physical and mirrors left and right parks', () => {
    const uniform = { leftField: 350, centerField: 350, rightField: 350 };
    for (const x of [-1, -0.28, 0, 0.28, 1]) {
      expect(wallDistanceFeet(uniform, { x, y: 1 })).toBe(350);
      expect(parkWallRadius(park(), { x, y: 1 })).toBe(1);
    }
    const left = park({ leftField: 300, centerField: 390, rightField: 350 });
    const right = park({ leftField: 350, centerField: 390, rightField: 300 });
    expect(parkWallRadius(left, { x: -0.6, y: 0.8 })).toBe(
      parkWallRadius(right, { x: 0.6, y: 0.8 }),
    );
  });

  it('reports the same modeled carry across parks and at their projected wall', () => {
    const contact = { x: -0.6, y: 0.8 };
    const short = park({ leftField: 300, centerField: 375, rightField: 300 });
    const long = park({ leftField: 350, centerField: 420, rightField: 350 });
    expect(modeledContactDistanceFeet(contact, short)).toBe(
      modeledContactDistanceFeet(contact, long),
    );
    expect(modeledContactDistanceFeet(contact)).toBe(modeledContactDistanceFeet(contact, park()));
    const radius = parkWallRadius(short, contact);
    expect(
      modeledContactDistanceFeet({ x: contact.x * radius, y: contact.y * radius }, short),
    ).toBeCloseTo(wallDistanceFeet(short.wallDistances, contact));
    expect(modeledContactDistanceFeet({ x: 0, y: 0 })).toBe(0);
  });
});
