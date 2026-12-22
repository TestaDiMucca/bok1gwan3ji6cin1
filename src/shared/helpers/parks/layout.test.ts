import { expect, it } from 'vitest';
import {
  defaultParkAlleys,
  generateParkLayout,
  regenerateParkBoundary,
} from '#data/generation/park-layout';
import { parkFamilies } from '#models/park-layout';
import {
  parkAnchors,
  layoutWall,
  boundaryDistance,
  foulOutline,
  insideFoulLimit,
} from './layout.ts';

const walls = { leftField: 310, centerField: 410, rightField: 345 };
const layout = {
  ...generateParkLayout('world/park', 'moon', 'wooden', walls),
  anchors: { leftCenter: 440, rightCenter: 375 },
  sections: [
    { from: -45, to: 0, type: 'wall' as const, material: 'wood' as const, height: 12 },
    { from: 0, to: 20, type: 'open' as const, material: 'neutral' as const, height: 0 },
    { from: 20, to: 45, type: 'treeline' as const, material: 'neutral' as const, height: 0 },
  ],
};
const park = { wallDistances: walls, layout };

it('generates curved outfields and reserves straight sections for Jewel Box layouts', () => {
  for (const family of parkFamilies) {
    const layout = generateParkLayout('world/park', 'earth', family, walls);
    expect(layout.anchors).toEqual(family === 'jewelBox' ? defaultParkAlleys(walls) : undefined);
    const uniform = { leftField: 420, centerField: 420, rightField: 420 };
    const roundPark = {
      wallDistances: uniform,
      layout: generateParkLayout('world/park', 'earth', family, uniform),
    };
    expect(roundPark.layout.anchors).toBeUndefined();
    for (const x of [-1, -0.5, 0, 0.5, 1])
      expect(layoutWall(roundPark, { x, y: 1 }).distance).toBe(420);
  }
});

it('intersects straight sections at the saved anchors and preserves corners', () => {
  for (const point of parkAnchors(park)) {
    const hit = layoutWall(park, point);
    expect(hit.distance).toBeCloseTo(Math.hypot(point.x, point.y));
    expect(Math.hypot(hit.normal.x, hit.normal.y)).toBeCloseTo(1);
  }
  const direction = { x: Math.sin(Math.PI / 18), y: Math.cos(Math.PI / 18) };
  expect(boundaryDistance(park, direction) - layoutWall(park, direction).distance).toBeCloseTo(60);
  expect(layoutWall(park, { x: 1, y: 1 }).section?.type).toBe('treeline');
});

it('keeps foul territory inside the connected backstop and foul limits', () => {
  expect(foulOutline(park)).toHaveLength(4);
  expect(insideFoulLimit({ x: -25, y: 0 }, park)).toBe(true);
  expect(insideFoulLimit({ x: -150, y: 0 }, park)).toBe(false);
  expect(insideFoulLimit({ x: 0, y: -100 }, park)).toBe(false);
});

it('regenerates boundaries without changing layout dimensions or the seed', () => {
  expect(generateParkLayout('world/park', 'moon', 'wooden', walls)).toEqual(
    generateParkLayout('world/park', 'moon', 'wooden', walls),
  );
  const next = regenerateParkBoundary(layout, 'moon');
  expect(next.seed).toBe(layout.seed);
  expect(next.anchors).toEqual(layout.anchors);
  expect(next.foul).toEqual(layout.foul);
  expect(next.variant).toBe(1);
});

it('generates more virtual boundaries in smaller parks', () => {
  const counts = (tier: 'sun' | 'earth' | 'moon') => {
    const result = { wall: 0, fence: 0, treeline: 0, open: 0 };
    for (let i = 0; i < 2000; i++)
      result[generateParkLayout('park-' + i, tier, 'wooden').sections[0].type]++;
    return result;
  };
  const sun = counts('sun'),
    earth = counts('earth'),
    moon = counts('moon');
  expect(sun.wall).toBeGreaterThan(1700);
  expect(earth.wall).toBeGreaterThan(1050);
  expect(earth.wall).toBeLessThan(1350);
  expect(moon.open).toBeGreaterThan(220);
  expect(moon.treeline).toBeGreaterThan(300);
  expect(sun.open).toBe(0);
});
