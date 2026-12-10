import { LandPathError, landPaths } from './land-path.ts';
import { SaxesParser } from 'saxes';
import type { DatabaseSync } from 'node:sqlite';
import type { MapPoint, MapPolygon, WorldMapData, WorldMapErrorPreview } from '#models/world-map';
import { cityGenerationEdgeBuffer, inside, mapHeight, mapWidth, onLand } from '#helpers/world-map';
import { parseArtwork } from '#server/management/artwork/svg-artwork';
import { invalid, ManagementError } from '#server/management/errors';

export class WorldMapValidationError extends ManagementError {
  readonly preview: WorldMapErrorPreview;
  constructor(message: string, preview: WorldMapErrorPreview) {
    super(400, message);
    this.preview = preview;
  }
}

export function readWorldMap(db: DatabaseSync): WorldMapData | null {
  const value = db.prepare('SELECT map_data FROM world_settings WHERE id=1').get()?.map_data;
  return value ? (JSON.parse(String(value)) as WorldMapData) : null;
}

function polygon(value: string | undefined): MapPolygon | undefined {
  const tokens = value?.trim().split(/[\s,]+/) ?? [];
  if (tokens.length < 6 || tokens.length > 400 || tokens.length % 2)
    throw new LandPathError('Each land polygon must have 3–200 coordinate pairs.');
  const numbers = tokens.map(Number);
  if (numbers.some((n) => !Number.isFinite(n)))
    throw new LandPathError('Land polygon coordinates must be finite numbers.');
  const points: MapPoint[] = [];
  for (let i = 0; i < numbers.length; i += 2) points.push([numbers[i], numbers[i + 1]]);
  return validatePolygon(points);
}

function validatePolygon(points: MapPoint[]): MapPolygon | undefined {
  if (points.length < 3 || points.length > 3000)
    throw new LandPathError('Each land outline must have 3–3,000 distinct points.');
  const seen = new Set<string>();
  for (const [x, y] of points) {
    const key = `${x},${y}`;
    if (seen.has(key))
      throw new LandPathError('Each land outline must have 3–3,000 distinct points.', {
        x: x - 12,
        y: y - 12,
        width: 24,
        height: 24,
      });
    seen.add(key);
  }
  if (points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y)))
    throw new LandPathError('Land coordinates must be finite numbers.');
  const minX = Math.max(0, Math.ceil(Math.min(...points.map(([x]) => x))));
  const maxX = Math.min(mapWidth, Math.floor(Math.max(...points.map(([x]) => x))));
  const minY = Math.max(0, Math.ceil(Math.min(...points.map(([, y]) => y))));
  const maxY = Math.min(mapHeight, Math.floor(Math.max(...points.map(([, y]) => y))));
  if (minX > maxX || minY > maxY) return undefined;
  validateEdges(points);
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++) if (onLand(x, y, [points])) return points;
  throw new LandPathError(
    'Each land outline must contain at least one whole-number map coordinate.',
  );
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
        throw new LandPathError(
          'Land outlines cannot cross or touch themselves.',
          intersectionBox(a, b, c, d),
        );
    }
  }
}

function intersectionBox(a: MapPoint, b: MapPoint, c: MapPoint, d: MapPoint) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const ex = d[0] - c[0],
    ey = d[1] - c[1];
  const denominator = dx * ey - dy * ex;
  const t = denominator ? ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / denominator : 0;
  const x = a[0] + t * dx,
    y = a[1] + t * dy;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > mapWidth || y < 0 || y > mapHeight)
    return undefined;
  const width = 24,
    height = 24;
  return {
    x: Math.max(0, Math.min(mapWidth - width, x - width / 2)),
    y: Math.max(0, Math.min(mapHeight - height, y - height / 2)),
    width,
    height,
  };
}

function tracedPolygons(value: string | undefined): MapPolygon[] {
  const outlines = landPaths(value)
    .map(validatePolygon)
    .filter((outline): outline is MapPolygon => outline !== undefined);
  for (const [index, outline] of outlines.entries()) {
    if (
      outlines.some(
        (other, otherIndex) => index !== otherIndex && inside(other, outline[0][0], outline[0][1]),
      )
    ) {
      const [x, y] = outline[0];
      throw new LandPathError('Nested land outlines and holes are not supported.', {
        x: x - 12,
        y: y - 12,
        width: 24,
        height: 24,
      });
    }
  }
  return outlines;
}

export function parseWorldMap(source: unknown): WorldMapData {
  if (typeof source !== 'string' || !source.trim() || Buffer.byteLength(source) > 256_000)
    return invalid('Choose an SVG file smaller than 256 KB.');
  let svg: string;
  try {
    svg = parseArtwork(source, 'logo', { ignoreUnknownStyles: true }).svg;
  } catch {
    return invalid(
      'The SVG has invalid XML or unsupported artwork. Use self-contained basic shapes and solid colors without scripts, references, filters, or gradients.',
    );
  }
  try {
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
        throw new LandPathError('Use one top-level land group without a transform.');
      if (stack.at(-1) === 'land') {
        if (!['polygon', 'path'].includes(name))
          throw new LandPathError('The land group can contain only polygons or paths.');
        if (attributes.transform) throw new LandPathError('Land shapes cannot use transforms.');
        if (land.length >= 64)
          throw new LandPathError('The map can have at most 64 land outlines.');
        const polygons =
          name === 'path'
            ? tracedPolygons(attributes.d)
            : [polygon(attributes.points)].filter(
                (outline): outline is MapPolygon => outline !== undefined,
              );
        if (land.length + polygons.length > 64)
          throw new LandPathError('The map can have at most 64 land outlines.');
        land.push(...polygons);
      }
      stack.push(isLand ? 'land' : name);
    });
    parser.on('closetag', () => {
      stack.pop();
    });
    parser.write(source).close();
    if (groups !== 1 || !land.length)
      throw new LandPathError('Add one top-level land group with at least one land outline.');
    const canGenerate = land.some((outline) => {
      const minX = Math.max(
        cityGenerationEdgeBuffer,
        Math.ceil(Math.min(...outline.map(([x]) => x))),
      );
      const maxX = Math.min(
        mapWidth - cityGenerationEdgeBuffer,
        Math.floor(Math.max(...outline.map(([x]) => x))),
      );
      const minY = Math.max(
        cityGenerationEdgeBuffer,
        Math.ceil(Math.min(...outline.map(([, y]) => y))),
      );
      const maxY = Math.min(
        mapHeight - cityGenerationEdgeBuffer,
        Math.floor(Math.max(...outline.map(([, y]) => y))),
      );
      for (let y = minY; y <= maxY; y++)
        for (let x = minX; x <= maxX; x++) if (inside(outline, x, y)) return true;
      return false;
    });
    if (!canGenerate)
      throw new LandPathError(
        'The map must have land at least 5 pixels from its edges for city generation.',
      );
    return { land, svg };
  } catch (error) {
    if (error instanceof LandPathError)
      throw new WorldMapValidationError(error.message, {
        svg,
        ...(error.location && { location: error.location }),
      });
    return invalid('The map has invalid SVG structure.');
  }
}

function validateRoot(name: string, attributes: Record<string, string>) {
  if (
    name !== 'svg' ||
    attributes.transform ||
    attributes.viewBox?.trim().replace(/\s+/g, ' ') !== '0 0 960 480'
  )
    throw new LandPathError('Use an SVG with viewBox 0 0 960 480 and no root transform.');
}
