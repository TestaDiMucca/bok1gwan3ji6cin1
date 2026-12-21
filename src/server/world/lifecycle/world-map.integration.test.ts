import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { saveEnrichedCity } from '#server/world/cities/editor';
import { pointOnLand } from '#helpers/world-map';
import { randomFor } from '#helpers/generation/selection';
import { parseWorldMap } from './world-map.ts';

it('uses only uploaded land for city placement and allows decoration above it', () => {
  const map = parseWorldMap(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480">
    <g id="land"><polygon points="20,20 100,20 100,100 20,100"/></g>
    <g id="decoration"><circle cx="30" cy="30" r="5"/><circle cx="5" cy="5" r="4"/></g>
  </svg>`);
  using db = openLeagueDatabase();
  db.prepare('UPDATE world_settings SET map_data=? WHERE id=1').run(JSON.stringify(map));
  expect(saveEnrichedCity(db, undefined, { name: 'Land', x: 30, y: 30 })).toMatchObject({
    x: 30,
    y: 30,
  });
  expect(() => saveEnrichedCity(db, undefined, { name: 'Water', x: 5, y: 5 })).toThrow('land');
  const point = pointOnLand(randomFor(42, 'custom'), map.land);
  expect(point.x).toBeGreaterThanOrEqual(20);
  expect(point.x).toBeLessThan(100);
});

it('accepts Inkscape land layers with closed straight-line paths and ignores editor metadata', () => {
  const map =
    parseWorldMap(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" viewBox="0 0 960 480">
    <sodipodi:namedview id="namedview1"/>
    <g id="layer1" inkscape:label="land" inkscape:groupmode="layer" style="fill:#aabbcc;stroke:none;stroke-dasharray:none">
      <path d="m 20,20 h 80 v 80 l -80,0 z" />
    </g>
    <g inkscape:label="decoration"><path d="M30 30 C40 10 60 10 70 30" style="fill:none;stroke:#123456;stroke-width:2"/></g>
  </svg>`);
  expect(map.land).toEqual([
    [
      [20, 20],
      [100, 20],
      [100, 100],
      [20, 100],
    ],
  ]);
  expect(map.svg).toContain('C40 10 60 10 70 30');
  expect(map.svg).not.toContain('sodipodi');
});

it('accepts traced compound paths with many points and separate islands', () => {
  const points = Array.from({ length: 300 }, (_, i) => {
    const angle = (2 * Math.PI * i) / 300;
    return `${100 + 60 * Math.cos(angle)} ${100 + 60 * Math.sin(angle)}`;
  });
  const map =
    parseWorldMap(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g id="land">
    <path d="M${points.join(' L')} Z M300 20 L350 20 L350 70 L300 70 Z"/>
  </g></svg>`);
  expect(map.land.map((part) => part.length)).toEqual([300, 4]);
  expect(pointOnLand(randomFor(12, 'map'), map.land)).toBeDefined();
});

it('rejects curved, open, nested, and transformed land paths', () => {
  const svg = (d: string, transform = '') =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g id="land"><path d="${d}" ${transform}/></g></svg>`;
  for (const source of [
    svg('M 20 20 C 50 10 60 20 90 20 L 90 90 Z'),
    svg('M20 20 L90 20 L90 90'),
    svg('M20 20 L90 20 L90 90 L20 90 Z M30 30 L40 30 L40 40 L30 40 Z'),
    svg('M20 20 L90 20 L90 90 Z', 'transform="translate(10)"'),
  ]) {
    expect(() => parseWorldMap(source)).toThrow();
  }
});

it('reports actionable reasons for map validation failures', () => {
  const wrap = (land: string, viewBox = '0 0 960 480') =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><g id="land">${land}</g></svg>`;
  for (const [source, message] of [
    [wrap('<path d="M20 20 C50 10 60 20 90 20 L90 90 Z"/>'), /contain curves/],
    [wrap('<path d="M20 20 L90 20 L90 90"/>'), /must be closed/],
    [wrap('<path transform="translate(10)" d="M20 20 L90 20 L90 90 Z"/>'), /cannot use transforms/],
    [
      wrap('<path d="M20 20 L90 20 L90 90 L20 90 Z M30 30 L40 30 L40 40 L30 40 Z"/>'),
      /Nested land outlines/,
    ],
    [wrap('<polygon points="20,20 90,20 90,90"/>', '0 0 100 100'), /viewBox 0 0 960 480/],
    [wrap('<circle cx="20" cy="20" r="10"/>'), /only polygons or paths/],
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g/></svg>',
      /top-level land group/,
    ],
    [wrap('<script/>'), /unsupported artwork/],
  ] as const)
    expect(() => parseWorldMap(source)).toThrow(message);
});

it('accepts land that extends past the map and keeps cities within its visible area', () => {
  const map = parseWorldMap(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480">
    <g id="land"><path d="M-50 -50 L1010 -50 L1010 530 L-50 530 Z M1100 10 L1150 10 L1150 50 L1100 50 Z"/></g></svg>`);
  expect(map.land).toHaveLength(1);
  expect(map.land[0][0]).toEqual([-50, -50]);
  using db = openLeagueDatabase();
  db.prepare('UPDATE world_settings SET map_data=? WHERE id=1').run(JSON.stringify(map));
  expect(() => saveEnrichedCity(db, undefined, { name: 'Outside', x: -1, y: 20 })).toThrow('land');
  expect(saveEnrichedCity(db, undefined, { name: 'Edge', x: 1, y: 20 })).toMatchObject({
    x: 1,
    y: 20,
  });
  const random = randomFor(83, 'custom-map-edge');
  for (let i = 0; i < 100; i++) {
    const { x, y } = pointOnLand(random, map.land);
    expect(x).toBeGreaterThanOrEqual(5);
    expect(x).toBeLessThanOrEqual(955);
    expect(y).toBeGreaterThanOrEqual(5);
    expect(y).toBeLessThanOrEqual(475);
  }
});

it('generates default-map cities away from the edge and rejects maps with only edge land', () => {
  const random = randomFor(84, 'default-map-edge');
  for (let i = 0; i < 100; i++) {
    const { x, y } = pointOnLand(random);
    expect(x).toBeGreaterThanOrEqual(5);
    expect(x).toBeLessThanOrEqual(955);
    expect(y).toBeGreaterThanOrEqual(5);
    expect(y).toBeLessThanOrEqual(475);
  }
  expect(() =>
    parseWorldMap(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480">
    <g id="land"><polygon points="0,0 4,0 4,480 0,480"/></g></svg>`),
  ).toThrow(/5 pixels/);
});

it('returns a safe preview and marks the point of a self-intersection or curve', () => {
  const svg = (path: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g id="land"><path d="${path}"/></g></svg>`;
  for (const [source, x, y] of [
    [svg('M20 20 L100 100 L100 20 L20 100 Z'), 60, 60],
    [svg('M20 20 C50 10 60 20 90 20 L90 90 Z'), 20, 20],
    [svg('M20 20 L90 20 L90 90'), 90, 90],
  ] as const) {
    try {
      parseWorldMap(source);
      throw new Error('Expected invalid map');
    } catch (error) {
      const preview = (
        error as {
          preview?: {
            svg: string;
            location?: { x: number; y: number; width: number; height: number };
          };
        }
      ).preview;
      expect(preview?.svg).toContain('<svg');
      expect(preview?.location).toMatchObject({ x: x - 12, y: y - 12, width: 24, height: 24 });
    }
  }
});
