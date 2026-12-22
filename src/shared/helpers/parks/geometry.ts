import type { FieldPoint } from '#models/game-result';
import type { FieldingPosition } from '#models/exhibition';
import type { FrozenParkContext, ParkWallDistances, ParkWallHeights } from '#models/park';
import { wallDistanceFeet } from './distance.ts';
export { wallDistanceFeet } from './distance.ts';
import { layoutWall } from './layout.ts';
import { startingFieldCoordinates } from '#helpers/field-layout';

export const neutralParkWalls: ParkWallDistances = {
  leftField: 330,
  centerField: 400,
  rightField: 330,
};

/** Interpolates wall heights with the same direction as wall distances. */
export function wallHeightFeet(heights: ParkWallHeights, point: FieldPoint): number {
  return wallDistanceFeet(heights, point);
}

/** Uses the same normalized contact coordinates for field drawing and wall clearance. */
export function parkWallRadius(context: FrozenParkContext, point: FieldPoint): number {
  const distance =
    context.layout?.anchors && !context.layout.legacyWalls
      ? layoutWall(context, point).distance
      : wallDistanceFeet(context.wallDistances, point);
  return distance / wallDistanceFeet(context.policy.neutralWalls, point);
}

/** Keeps outfield starting positions at least ten percent inside a shorter fence. */
export function parkFielderPoint(
  position: FieldingPosition,
  context?: FrozenParkContext,
): FieldPoint {
  const point = startingFieldCoordinates[position];
  if (!context || !['LF', 'CF', 'RF'].includes(position)) return point;
  const depth = Math.hypot(point.x, point.y);
  const scale = Math.min(1, (parkWallRadius(context, point) * 0.9) / depth);
  return scale === 1 ? point : { x: point.x * scale, y: point.y * scale };
}

/** Gives modeled horizontal carry, independent of the assigned park's dimensions. */
export function modeledContactDistanceFeet(
  contact: FieldPoint,
  context?: FrozenParkContext,
): number {
  return (
    Math.hypot(contact.x, contact.y) *
    wallDistanceFeet(context?.policy.neutralWalls ?? neutralParkWalls, contact)
  );
}
