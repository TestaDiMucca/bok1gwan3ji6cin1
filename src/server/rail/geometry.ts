import type { MapPoint } from '#models/world-map';
import { onLand } from '#helpers/world-map';

type Vector = readonly [number, number];
type Edge = readonly [MapPoint, MapPoint];

const difference = (a: MapPoint, b: MapPoint): Vector => [a[0] - b[0], a[1] - b[1]];
const cross = (a: Vector, b: Vector) => a[0] * b[1] - a[1] * b[0];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1];

export const distance = (a: MapPoint, b: MapPoint) => Math.hypot(...difference(a, b));

function edgeCuts(origin: MapPoint, vector: Vector, [a, b]: Edge) {
  const edge = difference(b, a);
  const offset = difference(a, origin);
  const denominator = cross(vector, edge);
  if (denominator === 0) {
    if (cross(offset, vector) !== 0) return [];
    return [
      dot(offset, vector) / dot(vector, vector),
      dot(difference(b, origin), vector) / dot(vector, vector),
    ];
  }
  const alongEdge = cross(offset, vector) / denominator;
  return alongEdge >= 0 && alongEdge <= 1 ? [cross(offset, edge) / denominator] : [];
}

function onCoast(point: MapPoint, [a, b]: Edge) {
  const edge = difference(b, a);
  const offset = difference(point, a);
  const length = Math.hypot(...edge);
  // Include coastlines in land. Allow for rounding after a segment intersection.
  const tolerance = 1e-9;
  if (length === 0) return Math.hypot(...offset) <= tolerance;
  const along = dot(offset, edge) / length;
  return (
    Math.abs(cross(edge, offset)) / length <= tolerance &&
    along >= -tolerance &&
    along <= length + tolerance
  );
}

export function waterMeasure(polygons: NonNullable<Parameters<typeof onLand>[2]>) {
  const edges = polygons.flatMap((polygon) =>
    polygon.map((point, index): Edge => [point, polygon[(index + 1) % polygon.length]]),
  );
  return (a: MapPoint, b: MapPoint) => {
    const vector = difference(b, a);
    const length = Math.hypot(...vector);
    if (length === 0) return 0;
    const cuts = edges.flatMap((edge) => edgeCuts(a, vector, edge)).filter((t) => t > 0 && t < 1);
    cuts.sort((left, right) => left - right).push(1);
    let start = 0;
    let water = 0;
    for (const end of cuts) {
      const mid = (start + end) / 2;
      const point: MapPoint = [a[0] + mid * vector[0], a[1] + mid * vector[1]];
      if (end > start && !onLand(...point, polygons) && !edges.some((edge) => onCoast(point, edge)))
        water += (end - start) * length;
      start = end;
    }
    return water;
  };
}

export function railPath(
  a: MapPoint,
  b: MapPoint,
  water: ReturnType<typeof waterMeasure>,
  waterLimit: number,
  maxLength: number,
  heavy: boolean,
  isLand: (point: MapPoint) => boolean,
): readonly MapPoint[] | undefined {
  const length = distance(a, b);
  if (length === 0 || length > maxLength) return;
  const directWater = water(a, b);
  if (directWater === 0) return [a, b];
  const [dx, dy] = difference(b, a);
  // Test bends on either side of the direct link. Offsets are in map units.
  const bends = [-36, -20, -10, 10, 20, 36].map((offset): MapPoint => [
    (a[0] + b[0]) / 2 - (dy * offset) / length,
    (a[1] + b[1]) / 2 + (dx * offset) / length,
  ]);
  let best = directWater <= waterLimit ? { path: [a, b], water: directWater, length } : undefined;
  for (const bend of bends) {
    if (!isLand(bend) || (heavy && dot(difference(a, bend), difference(b, bend)) > 0)) continue;
    const length = distance(a, bend) + distance(bend, b);
    if (length > maxLength) continue;
    const crossing = water(a, bend) + water(bend, b);
    if (crossing > waterLimit) continue;
    if (!best || crossing < best.water || (crossing === best.water && length < best.length))
      best = { path: [a, bend, b], water: crossing, length };
  }
  return best?.path;
}
