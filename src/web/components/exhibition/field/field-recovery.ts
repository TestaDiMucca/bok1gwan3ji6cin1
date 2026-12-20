import { baseCoordinates } from '#helpers/field-layout';
import { parkFielderPoint } from '#helpers/parks/geometry';
import type { FrozenParkContext } from '#models/park';
import type { FieldingPosition } from '#models/exhibition';
import type { BaseNumber, DefensiveAssignment, FieldPoint } from '#models/game-result';

export { fielderTravelSeconds, shallowPickup } from '#helpers/field-recovery';

const fieldTravelPerSecond = 0.099;
const reactionSeconds = 0.23;

function advance(from: FieldPoint, direction: FieldPoint, distance: number): FieldPoint {
  return { x: from.x + direction.x * distance, y: from.y + direction.y * distance };
}

export function backupStep(
  fielder: FieldingPosition,
  point: FieldPoint,
  seconds: number,
  context?: FrozenParkContext,
): FieldPoint | undefined {
  const start = parkFielderPoint(fielder, context);
  const distance = Math.hypot(point.x - start.x, point.y - start.y);
  const range = (seconds - reactionSeconds) * fieldTravelPerSecond;
  if (range <= 0 || distance > range * 1.25 || distance <= range) return undefined;
  return advance(
    start,
    { x: (point.x - start.x) / distance, y: (point.y - start.y) / distance },
    Math.min(0.09, range),
  );
}

export function coverageDestination(assignment: DefensiveAssignment) {
  if (assignment.at.kind === 'base')
    return { base: assignment.at.base, point: baseCoordinates[assignment.at.base] };
  if (assignment.at.kind !== 'point') return undefined;
  const { point } = assignment.at;
  const base = ([1, 2, 3, 4] as const).reduce<BaseNumber>((nearest, next) => {
    const distanceTo = ({ x, y }: FieldPoint) => Math.hypot(point.x - x, point.y - y);
    return distanceTo(baseCoordinates[next]) < distanceTo(baseCoordinates[nearest])
      ? next
      : nearest;
  }, 1);
  return { base, point };
}
