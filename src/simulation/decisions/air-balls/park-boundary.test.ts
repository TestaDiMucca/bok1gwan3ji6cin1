import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { resolveRangeFielding } from '../defense/range-fielding.ts';
import { expect, it } from 'vitest';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { generateParkLayout } from '#data/generation/park-layout';
import { groundWallRebound, wallEncounter, wallRebound } from './wall-flight.ts';
import { caughtFoulInPark } from './foul-territory.ts';
import { standardV24 } from '#data/simulation/profiles/slice1/standard-v24';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { FrozenParkContext } from '#models/park';
import type { ParkBoundaryType, ParkMaterial } from '#models/park-layout';

const walls = { leftField: 330, centerField: 400, rightField: 330 };
const park: FrozenParkContext = {
  id: 'park',
  revision: 1,
  cityId: 'city',
  city: 'City',
  name: 'Park',
  tier: 'moon',
  capacity: 8000,
  quirks: [],
  policy: parkEffectPolicy,
  wallDistances: walls,
  wallHeights: { leftField: 10, centerField: 10, rightField: 10 },
  layout: generateParkLayout('park', 'moon', 'wooden', walls),
};
const ball = { x: 0, y: 1.3, kind: 'flyBall', launchAngle: 20 } as const;
function withSection(
  type: ParkBoundaryType,
  material: ParkMaterial = 'neutral',
): FrozenParkContext {
  return {
    ...park,
    layout: { ...park.layout!, sections: [{ from: -45, to: 45, type, material, height: 50 }] },
  };
}

it('uses the outer limit for open fields and the nominal limit for treelines', () => {
  const tree = wallEncounter(ball, withSection('treeline'), 3000)!;
  const open = wallEncounter(ball, withSection('open'), 3000)!;
  expect(tree.clears).toBe(true);
  expect(open.clears).toBe(true);
  expect(open.point.y).toBeGreaterThan(tree.point.y);
  expect(wallEncounter({ ...ball, y: 1.05 }, withSection('open'), 3000)).toBeUndefined();
});

it('retains more rebound speed on masonry than padding', () => {
  function rebound(material: ParkMaterial) {
    const p = withSection('wall', material);
    const hit = wallEncounter(ball, p, 3000)!;
    expect(hit.clears).toBe(false);
    return { hit, end: wallRebound(ball, p, hit, 3000) };
  }
  const masonry = rebound('masonry'),
    padding = rebound('padding');
  expect(
    Math.hypot(
      masonry.end.point.x - masonry.hit.point.x,
      masonry.end.point.y - masonry.hit.point.y,
    ),
  ).toBeGreaterThan(
    Math.hypot(
      padding.end.point.x - padding.hit.point.x,
      padding.end.point.y - padding.hit.point.y,
    ),
  );
});

it('keeps foul tips out of the foul-fly catch path', () => {
  expect(
    caughtFoulInPark(
      'foulTip',
      1,
      () => 0,
      () => 0,
      park,
      exhibitionFixture.home,
      standardV24.v3.range,
    ),
  ).toBeUndefined();
});

it('does not award at the nominal outline of an open field', () => {
  const open = {
    ...withSection('open'),
    wallDistances: { leftField: 250, centerField: 250, rightField: 250 },
    groundRules: [{ name: 'Nominal', from: -45, to: 45, award: 2 as const }],
  };
  const contact = {
    ...standardV2.contact,
    profiles: { ...standardV2.contact.profiles, single: { angle: [-9, -9], distance: [0.7, 0.7] } },
  } as const;
  const result = resolveRangeFielding(
    'single',
    {
      defense: exhibitionFixture.home,
      batter: exhibitionFixture.away.lineup[0],
      firstOccupied: false,
      parkContext: open,
      wallPhysics: true,
      boundary: standardV24.v3.boundary,
      fieldingEvidence: true,
    },
    contact,
    standardV24.v3.range,
    () => 0.5,
    () => 0.5,
  );
  expect(result?.contact.boundary).toBeUndefined();
});

it('reflects rolling balls using the physical section material', () => {
  const ground = { ...ball, kind: 'groundBall' as const };
  const point = { x: 0, y: 1 };
  const wood = groundWallRebound(ground, withSection('wall', 'wood'), 50, 1000, 2000);
  const padding = groundWallRebound(ground, withSection('wall', 'padding'), 50, 1000, 2000);
  expect(Math.hypot(wood.point.x - point.x, wood.point.y - point.y)).toBeGreaterThan(
    Math.hypot(padding.point.x - point.x, padding.point.y - point.y),
  );
  expect(wood.endMs).toBeGreaterThan(1000);
});

it('checks foul space and arrival before recording a foul catch', () => {
  const values = [0, 0.1, 0.5, 0.1, 0.2];
  const location = () => values.shift() ?? 0.2;
  const caught = caughtFoulInPark(
    'foul',
    1,
    location,
    () => 0,
    park,
    exhibitionFixture.home,
    standardV24.v3.range,
  );
  expect(caught?.fielding?.possessionMs).toBeGreaterThan(0);
  expect(caught?.motion?.[0].kind).toBe('flight');
  expect(
    caughtFoulInPark(
      'foulBunt',
      1,
      () => 0,
      () => 0,
      park,
      exhibitionFixture.home,
      standardV24.v3.range,
    ),
  ).toBeUndefined();
});

it('continues a reachable but mishandled ground ball to the wall', () => {
  const walls = { leftField: 200, centerField: 200, rightField: 200 };
  const field = {
    ...park,
    wallDistances: walls,
    layout: {
      ...park.layout!,
      anchors: undefined,
      sections: [
        { from: -45, to: 45, type: 'wall' as const, material: 'wood' as const, height: 10 },
      ],
    },
  };
  const contact = {
    ...standardV2.contact,
    profiles: { ...standardV2.contact.profiles, single: { angle: [-9, -9], distance: [0.9, 0.9] } },
  } as const;
  const tuning = {
    ...standardV24.v3.range,
    ground: {
      ...standardV24.v3.range.ground,
      rollBaseMs: 8000,
      rollPerDistanceMs: 0,
      rollJitterMs: 0,
      misplay: 0.99,
    },
  };
  const run = (roll: number) =>
    resolveRangeFielding(
      'single',
      {
        defense: exhibitionFixture.home,
        batter: exhibitionFixture.away.lineup[0],
        firstOccupied: false,
        parkContext: field,
      },
      contact,
      tuning,
      () => 0.5,
      () => roll,
    );
  expect(run(0)?.contact.wall).toBeUndefined();
  expect(run(0.5)?.contact.motion?.map((segment) => segment.kind)).toEqual(['roll', 'roll']);
});
