import type { MapPoint, MapPolygon } from '#models/world-map';
import type { RegionId, WorldRegion } from '#models/world-enrichment';
import { regionForCoordinates, defaultLocaleWeights } from '#data/generation/city-regions';
import { distanceToPolygon, inside } from '#helpers/world-map';

type Shape = { polygons: MapPolygon[]; area: number; center: MapPoint };

function area(polygon: MapPolygon) {
  return (
    Math.abs(
      polygon.reduce((sum, [x, y], i) => {
        const [nx, ny] = polygon[(i + 1) % polygon.length];
        return sum + x * ny - nx * y;
      }, 0),
    ) / 2
  );
}

function shape(polygons: MapPolygon[]): Shape {
  let weight = 0,
    x = 0,
    y = 0;
  for (const polygon of polygons) {
    const size = area(polygon);
    if (!size) continue;
    const cross = polygon.map(([px, py], i) => {
      const [nx, ny] = polygon[(i + 1) % polygon.length];
      return px * ny - nx * py;
    });
    const signed = cross.reduce((a, b) => a + b, 0);
    if (!signed) continue;
    x +=
      (size *
        polygon.reduce(
          (sum, p, i) => sum + (p[0] + polygon[(i + 1) % polygon.length][0]) * cross[i],
          0,
        )) /
      (3 * signed);
    y +=
      (size *
        polygon.reduce(
          (sum, p, i) => sum + (p[1] + polygon[(i + 1) % polygon.length][1]) * cross[i],
          0,
        )) /
      (3 * signed);
    weight += size;
  }
  return { polygons, area: weight, center: weight ? [x / weight, y / weight] : [0, 0] };
}

function touches(a: MapPolygon, b: MapPolygon) {
  const bounds = (polygon: MapPolygon) => ({
    minX: Math.min(...polygon.map(([x]) => x)),
    maxX: Math.max(...polygon.map(([x]) => x)),
    minY: Math.min(...polygon.map(([, y]) => y)),
    maxY: Math.max(...polygon.map(([, y]) => y)),
  });
  const first = bounds(a),
    second = bounds(b);
  if (
    first.maxX < second.minX ||
    second.maxX < first.minX ||
    first.maxY < second.minY ||
    second.maxY < first.minY
  )
    return false;
  if (a.some(([x, y]) => inside(b, x, y)) || b.some(([x, y]) => inside(a, x, y))) return true;
  const cross = (p: MapPoint, q: MapPoint, r: MapPoint) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return a.some((p, i) => {
    const q = a[(i + 1) % a.length];
    return b.some((r, j) => {
      const s = b[(j + 1) % b.length];
      return (
        cross(p, q, r) * cross(p, q, s) <= 0 &&
        cross(r, s, p) * cross(r, s, q) <= 0 &&
        Math.max(p[0], q[0]) >= Math.min(r[0], s[0]) &&
        Math.max(r[0], s[0]) >= Math.min(p[0], q[0]) &&
        Math.max(p[1], q[1]) >= Math.min(r[1], s[1]) &&
        Math.max(r[1], s[1]) >= Math.min(p[1], q[1])
      );
    });
  });
}

function landMasses(polygons: readonly MapPolygon[]) {
  const groups: MapPolygon[][] = [];
  for (const polygon of polygons) {
    if (area(polygon) <= 0) continue;
    const matches = groups.filter((group) => group.some((other) => touches(polygon, other)));
    const merged = [polygon, ...matches.flat()];
    for (const match of matches) groups.splice(groups.indexOf(match), 1);
    groups.push(merged);
  }
  return groups.map(shape).sort((a, b) => b.area - a.area || a.center[0] - b.center[0]);
}

function clip(polygon: MapPolygon, axis: 0 | 1, cut: number, lower: boolean): MapPolygon {
  const output: MapPoint[] = [];
  const valid = (point: MapPoint) => (lower ? point[axis] <= cut : point[axis] >= cut);
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % polygon.length];
    if (valid(a)) output.push(a);
    if (valid(a) !== valid(b)) {
      const t = (cut - a[axis]) / (b[axis] - a[axis]);
      output.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
  }
  return output;
}

function subdivide(mass: Shape, limit: number): Shape[] {
  if (mass.area <= limit) return [mass];
  const points = mass.polygons.flat();
  const bounds = ([0, 1] as const).map(
    (axis) =>
      [Math.min(...points.map((p) => p[axis])), Math.max(...points.map((p) => p[axis]))] as const,
  );
  const axis = bounds[0][1] - bounds[0][0] >= bounds[1][1] - bounds[1][0] ? 0 : 1;
  let [low, high] = bounds[axis];
  const half = (cut: number, lower: boolean) =>
    shape(
      mass.polygons
        .map((p) => clip(p, axis, cut, lower))
        .filter((p) => p.length >= 3 && area(p) > 0),
    );
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (half(mid, true).area < mass.area / 2) low = mid;
    else high = mid;
  }
  const cut = (low + high) / 2;
  const left = half(cut, true),
    right = half(cut, false);
  if (!left.area || !right.area) return [mass];
  return [...subdivide(left, limit), ...subdivide(right, limit)];
}

/** Divide large land masses and attach small islands to the nearest region. */
export function generateRegions(land: readonly MapPolygon[]): WorldRegion[] {
  const masses = landMasses(land);
  if (!masses.length) throw new Error('The map has no land for regions.');
  const total = masses.reduce((sum, mass) => sum + mass.area, 0);
  // Keep small islands with a nearby region and aim for about eight regions.
  const small = Math.max(120, total * 0.025);
  const target = Math.max(small, total / 8);
  const major = masses.filter((mass) => mass.area >= small);
  if (!major.length) major.push(masses[0]);
  const regions = major.flatMap((mass) => subdivide(mass, target * 1.5));
  for (const island of masses.filter((mass) => !major.includes(mass))) {
    const distance = (region: Shape) =>
      Math.min(...region.polygons.map((polygon) => distanceToPolygon(polygon, ...island.center)));
    const nearest = regions.reduce((best, next) => (distance(next) < distance(best) ? next : best));
    nearest.polygons.push(...island.polygons);
  }
  return regions
    .sort((a, b) => a.center[0] - b.center[0] || a.center[1] - b.center[1])
    .map((region, index) => {
      const locale = regionForCoordinates(...region.center);
      return {
        id: `region-${index + 1}` as RegionId,
        name: `Region ${index + 1}`,
        localeWeights: defaultLocaleWeights(locale),
        revision: 0,
        polygons: region.polygons,
      };
    });
}
