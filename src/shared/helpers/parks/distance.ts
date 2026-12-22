import type { FieldPoint } from '#models/game-result';
import type { ParkWallDistances } from '#models/park';

/** Interpolates the wall's distance in feet between the foul poles and center field. */
export function wallDistanceFeet(walls: ParkWallDistances, point: FieldPoint): number {
  const angle = Math.atan2(point.x, point.y);
  const side = angle < 0 ? walls.leftField : walls.rightField;
  // Meet smoothly at center field instead of making a corner in the projected fence.
  const fraction = 2 * Math.sin(Math.min(Math.PI / 4, Math.abs(angle))) ** 2;
  return walls.centerField + (side - walls.centerField) * fraction;
}
