import { landPath } from './land-path.ts';
import { SaxesParser } from 'saxes';
import type { DatabaseSync } from 'node:sqlite';
import type { MapPoint, MapPolygon, WorldMapData } from '#models/world-map';
import { mapHeight, mapWidth, onLand } from '#helpers/world-map';
import { parseArtwork } from '#server/management/artwork/svg-artwork';
import { invalid } from '#server/management/errors';

export function readWorldMap(db: DatabaseSync): WorldMapData | null {
  const value = db.prepare('SELECT map_data FROM world_settings WHERE id=1').get()?.map_data;
  return value ? (JSON.parse(String(value)) as WorldMapData) : null;
}

function polygon(value: string | undefined, path = false): MapPolygon {
  if (path) return validatePolygon(landPath(value));
  const tokens = value?.trim().split(/[\s,]+/) ?? [];
  if (tokens.length < 6 || tokens.length > 400 || tokens.length % 2) throw new Error();
  const numbers = tokens.map(Number);
  if (numbers.some((n, i) => !Number.isFinite(n) || n < 0 || n > (i % 2 ? mapHeight : mapWidth)))
    throw new Error();
  const points: MapPoint[] = [];
  for (let i = 0; i < numbers.length; i += 2) points.push([numbers[i], numbers[i + 1]]);
  return validatePolygon(points);
}

function validatePolygon(points: MapPoint[]): MapPolygon {
  if (
    points.length < 3 ||
    points.length > 200 ||
    new Set(points.map((p) => p.join(','))).size !== points.length
  )
    throw new Error();
  if (
    points.some(
      ([x, y]) =>
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        x < 0 ||
        x > mapWidth ||
        y < 0 ||
        y > mapHeight,
    )
  )
    throw new Error();
  validateEdges(points);
  const minX = Math.ceil(Math.min(...points.map(([x]) => x)));
  const maxX = Math.floor(Math.max(...points.map(([x]) => x)));
  const minY = Math.ceil(Math.min(...points.map(([, y]) => y)));
  const maxY = Math.floor(Math.max(...points.map(([, y]) => y)));
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++) if (onLand(x, y, [points])) return points;
  throw new Error();
}

function validateEdges(points: readonly MapPoint[]) {
  const orient = (a: MapPoint, b: MapPoint, c: MapPoint) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length];
    for (let j = i + 1; j < points.length; j++) {
      if (j === i + 1 || (i === 0 && j === points.length - 1)) continue;
      const c = points[j],
        d = points[(j + 1) % points.length];
      if (
        orient(a, b, c) * orient(a, b, d) <= 0 &&
        orient(c, d, a) * orient(c, d, b) <= 0 &&
        Math.max(a[0], b[0]) >= Math.min(c[0], d[0]) &&
        Math.max(c[0], d[0]) >= Math.min(a[0], b[0]) &&
        Math.max(a[1], b[1]) >= Math.min(c[1], d[1]) &&
        Math.max(c[1], d[1]) >= Math.min(a[1], b[1])
      )
        throw new Error();
    }
  }
}

export function parseWorldMap(source: unknown): WorldMapData {
  if (typeof source !== 'string' || !source.trim() || Buffer.byteLength(source) > 256_000)
    return invalid('Choose an SVG file smaller than 256 KB.');
  try {
    const svg = parseArtwork(source, 'logo', { ignoreUnknownStyles: true }).svg;
    const stack: string[] = [];
    const land: MapPolygon[] = [];
    let groups = 0;
    const parser = new SaxesParser();
    parser.on('doctype', () => {
      throw new Error();
    });
    parser.on('opentag', ({ name, attributes }) => {
      if (!stack.length) validateRoot(name, attributes);
      const isLand =
        name === 'g' && (attributes.id === 'land' || attributes['inkscape:label'] === 'land');
      if (isLand && (stack.length !== 1 || attributes.transform || ++groups !== 1))
        throw new Error();
      if (stack.at(-1) === 'land') {
        if (!['polygon', 'path'].includes(name) || attributes.transform || land.length >= 64)
          throw new Error();
        land.push(polygon(name === 'path' ? attributes.d : attributes.points, name === 'path'));
      }
      stack.push(isLand ? 'land' : name);
    });
    parser.on('closetag', () => {
      stack.pop();
    });
    parser.write(source).close();
    if (groups !== 1 || !land.length) throw new Error();
    return { land, svg };
  } catch {
    return invalid(
      'Use a 0 0 960 480 SVG with one land group of simple, in-bounds polygons or closed straight-line paths. Use supported, self-contained shapes for decoration.',
    );
  }
}

function validateRoot(name: string, attributes: Record<string, string>) {
  if (
    name !== 'svg' ||
    attributes.transform ||
    attributes.viewBox?.trim().replace(/\s+/g, ' ') !== '0 0 960 480'
  )
    throw new Error();
}
