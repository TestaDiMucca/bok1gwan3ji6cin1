import type { ParkGroundRule } from '#models/park';
import type { FieldPoint } from '#models/game-result';

/** Wall sections use degrees from center field, negative toward left. */
export function wallSectionDegrees(point: FieldPoint) {
  return (Math.atan2(point.x, point.y) * 180) / Math.PI;
}

export function groundRuleAt(rules: readonly ParkGroundRule[] | undefined, point: FieldPoint) {
  const angle = wallSectionDegrees(point);
  return rules?.find(
    ({ from, to }) => angle >= from && (angle < to || (to === 45 && angle <= to + 1e-8)),
  );
}
