import type { FieldPoint } from '#models/game-result';
import type { FieldingPosition } from '#models/exhibition';
import type { FrozenParkContext, ParkWallDistances, ParkWallHeights } from '#models/park';
import { startingFieldCoordinates } from '#helpers/field-layout';

export const neutralParkWalls: ParkWallDistances = {
  leftField: 330,
  centerField: 400,
  rightField: 330,
};

/** Interpolates the wall's distance in feet between the foul poles and center field. */
export function wallDistanceFeet(walls: ParkWallDistances, point: FieldPoint): number {
  const angle = Math.atan2(point.x, point.y);
  const side = angle < 0 ? walls.leftField : walls.rightField;
  // Meet smoothly at center field instead of making a corner in the projected fence.
  const fraction = 2 * Math.sin(Math.min(Math.PI / 4, Math.abs(angle))) ** 2;
  return walls.centerField + (side - walls.centerField) * fraction;
}

/** Interpolates wall heights with the same direction as wall distances. */
export function wallHeightFeet(heights: ParkWallHeights, point: FieldPoint): number {
  return wallDistanceFeet(heights, point);
}

/** Uses the same normalized contact coordinates for field drawing and wall clearance. */
export function parkWallRadius(context: FrozenParkContext, point: FieldPoint): number {
  return (
    wallDistanceFeet(context.wallDistances, point) /
    wallDistanceFeet(context.policy.neutralWalls, point)
  );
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
