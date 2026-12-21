import { expect, it } from 'vitest';
import type { MapPolygon } from '#models/world-map';
import { regionAtPoint } from '#data/generation/city-regions';
import { generateRegions } from './generate.ts';

function rectangle(x: number, y: number, width: number, height: number): MapPolygon {
  return [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ];
}

it('splits large land, joins touching outlines and attaches small islands deterministically', () => {
  const land = [
    rectangle(10, 10, 400, 200),
    rectangle(410, 10, 100, 200),
    rectangle(515, 20, 4, 4),
    rectangle(700, 10, 100, 100),
  ];
  const regions = generateRegions(land);
  expect(generateRegions(land)).toEqual(regions);
  expect(regions.length).toBeGreaterThan(2);
  expect(regionAtPoint(515.5, 21, regions)).toBe(regionAtPoint(509, 21, regions));
  expect(regionAtPoint(750, 50, regions)).not.toBe(regionAtPoint(200, 50, regions));
  for (const [x, y] of [
    [11, 11],
    [200, 100],
    [409, 100],
    [450, 100],
    [509, 100],
    [750, 50],
  ]) {
    const id = regionAtPoint(x, y, regions);
    expect(regions.some((region) => region.id === id)).toBe(true);
  }
  expect(() => generateRegions([])).toThrow('no land');
});
