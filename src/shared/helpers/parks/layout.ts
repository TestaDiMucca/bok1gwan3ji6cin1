import type { FieldPoint } from '#models/game-result';
import type { FrozenParkContext, ParkWallDistances } from '#models/park';
import type { ParkLayout, ParkSection } from '#models/park-layout';
import { wallDistanceFeet } from './distance.ts';

type ParkShape = { readonly wallDistances: ParkWallDistances; readonly layout?: ParkLayout };
const radians = Math.PI / 180;

function direction(angle: number): FieldPoint {
  return { x: Math.sin(angle * radians), y: Math.cos(angle * radians) };
}

function cross(a: FieldPoint, b: FieldPoint) {
  return a.x * b.y - a.y * b.x;
}

function subtract(a: FieldPoint, b: FieldPoint): FieldPoint {
  return { x: a.x - b.x, y: a.y - b.y };
}

/** Return the saved anchors in feet, from left to right. */
export function parkAnchors(park: ParkShape): FieldPoint[] {
  const { leftField, centerField, rightField } = park.wallDistances;
  const anchors = park.layout?.anchors;
  const distances = [
    leftField,
    anchors?.leftCenter ?? (leftField + centerField) / 2,
    centerField,
    anchors?.rightCenter ?? (centerField + rightField) / 2,
    rightField,
  ];
  return distances.map((distance, index) => {
    const d = direction(-45 + index * 22.5);
    return { x: d.x * distance, y: d.y * distance };
  });
}

export function parkSection(park: ParkShape, point: FieldPoint): ParkSection | undefined {
  const angle = Math.atan2(point.x, point.y) / radians;
  const sections = park.layout?.sections;
  return sections?.find(
    (section, index) =>
      angle >= section.from - 1e-8 &&
      (angle < section.to || (index === sections.length - 1 && angle <= section.to + 1e-8)),
  );
}

/** Intersect a ray with the straight anchor segment at its bearing. */
export function layoutWall(park: ParkShape, point: FieldPoint) {
  const angle = Math.max(-45, Math.min(45, Math.atan2(point.x, point.y) / radians));
  const index = Math.min(3, Math.floor((angle + 45) / 22.5));
  const anchors = parkAnchors(park);
  const a = anchors[index],
    b = anchors[index + 1];
  const d = direction(angle);
  const segment = subtract(b, a);
  const distance = park.layout?.anchors
    ? cross(a, segment) / cross(d, segment)
    : wallDistanceFeet(park.wallDistances, point);
  const length = Math.hypot(segment.x, segment.y);
  return {
    distance,
    point: { x: d.x * distance, y: d.y * distance },
    get normal() {
      return park.layout?.anchors
        ? { x: -segment.y / length, y: segment.x / length }
        : curvedNormal(park, angle);
    },
    section: parkSection(park, point),
  };
}

function curvedNormal(park: ParkShape, angle: number): FieldPoint {
  const at = (bearing: number) => {
    const d = direction(bearing);
    const distance = wallDistanceFeet(park.wallDistances, d);
    return { x: d.x * distance, y: d.y * distance };
  };
  const a = at(Math.max(-45, angle - 0.001));
  const b = at(Math.min(45, angle + 0.001));
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: (b.y - a.y) / length, y: (a.x - b.x) / length };
}

export function boundaryDistance(park: ParkShape, point: FieldPoint): number {
  const wall = layoutWall(park, point);
  return sectionDistance(wall.distance, wall.section, true);
}

function sectionDistance(distance: number, section: ParkSection | undefined, outer: boolean) {
  // Open fields retain 60 feet of playable space beyond their nominal outline.
  return distance + (outer && section?.type === 'open' ? 60 : 0);
}

/** Convert between the simulation's normalized coordinates and physical feet. */
export function parkFeet(point: FieldPoint, park: FrozenParkContext): FieldPoint {
  const scale = wallDistanceFeet(park.policy.neutralWalls, point);
  return { x: point.x * scale, y: point.y * scale };
}

export function parkCoordinates(point: FieldPoint, park: FrozenParkContext): FieldPoint {
  const scale = wallDistanceFeet(park.policy.neutralWalls, point);
  return { x: point.x / scale, y: point.y / scale };
}

/** Return the foul limits in feet. The foul lines remain at 45 degrees. */
export function foulOutline(park: ParkShape): FieldPoint[] {
  const foul = park.layout?.foul;
  if (!foul) return [];
  const poles = parkAnchors(park);
  return [
    poles[0],
    { x: -foul.left, y: -foul.backstop },
    { x: foul.right, y: -foul.backstop },
    poles[4],
  ];
}

export function insideFoulLimit(point: FieldPoint, park: ParkShape): boolean {
  const outline = foulOutline(park);
  if (!outline.length) return true;
  // Intersect the ray from home with the relevant side or backstop segment.
  const side = point.x < 0 ? 0 : 2;
  for (const index of [side, 1]) {
    const a = outline[index],
      segment = subtract(outline[index + 1], a);
    const denominator = cross(point, segment);
    if (Math.abs(denominator) < 1e-8) continue;
    const t = cross(a, segment) / denominator;
    const u = cross(a, point) / denominator;
    if (t >= 0 && u >= 0 && u <= 1) return t >= 1;
  }
  return false;
}

/** Sample a section in feet, retaining the anchor bearings at sharp corners. */
export function sectionBoundaryPoints(
  park: ParkShape,
  section: ParkSection,
  offset = 0,
  outer = false,
): FieldPoint[] {
  const angles = new Set(
    Array.from({ length: 33 }, (_, i) => section.from + ((section.to - section.from) * i) / 32),
  );
  for (const angle of [-22.5, 0, 22.5])
    if (angle > section.from && angle < section.to) angles.add(angle);
  return [...angles]
    .sort((a, b) => a - b)
    .map((angle) => {
      const d = direction(angle);
      const distance = sectionDistance(layoutWall(park, d).distance, section, outer) + offset;
      return { x: d.x * distance, y: d.y * distance };
    });
}

/** Follow the saved boundary when drawing the backdrop. */
export function parkBackdropPoints(park: ParkShape, section: ParkSection): FieldPoint[] {
  return sectionBoundaryPoints(park, section, 14, true);
}

/** Leave space between trees along the backdrop. */
export function parkTreePoints(backdrop: readonly FieldPoint[]): FieldPoint[] {
  return backdrop.filter((_, i) => i % 2 === 0);
}
