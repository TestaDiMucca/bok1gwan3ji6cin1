import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/storage/database';
import { saveEnrichedCity } from '#server/cities/editor';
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

it('rejects curved, open, multi-part, and transformed land paths', () => {
  const svg = (d: string, transform = '') =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g id="land"><path d="${d}" ${transform}/></g></svg>`;
  for (const source of [
    svg('M 20 20 C 50 10 60 20 90 20 L 90 90 Z'),
    svg('M20 20 L90 20 L90 90'),
    svg('M20 20 L90 20 L90 90 Z M100 100 L120 100 L120 120 Z'),
    svg('M20 20 L90 20 L90 90 Z', 'transform="translate(10)"'),
  ]) {
    expect(() => parseWorldMap(source)).toThrow();
  }
});
