import { baseCoordinates } from '#helpers/field-layout';
import { parkFielderPoint } from '#helpers/parks/geometry';
import type { FrozenParkContext } from '#models/park';
import type { FieldingPosition } from '#models/exhibition';
import type {
  BattedBall,
  BaseNumber,
  DefensiveAssignment,
  DefensiveTouch,
  FieldPoint,
} from '#models/game-result';

const fieldTravelPerSecond = 0.099;
const reactionSeconds = 0.23;
const rollPerSecond = 0.15;
const maxShallowRoll = 0.16;

function advance(from: FieldPoint, direction: FieldPoint, distance: number): FieldPoint {
  return { x: from.x + direction.x * distance, y: from.y + direction.y * distance };
}

export function shallowPickup(
  contact: BattedBall,
  touch: DefensiveTouch | undefined,
  landing: number,
  possession?: number,
  context?: FrozenParkContext,
) {
  if (!touch || touch.at.kind !== 'contact' || touch.retires || !isOutfielder(touch.fielder))
    return undefined;
  const depth = Math.hypot(contact.x, contact.y);
  if (depth === 0 || depth >= 0.66) return undefined;
  const { x, y } = parkFielderPoint(touch.fielder, context);
  const direction = { x: contact.x / depth, y: contact.y / depth };
  const forward = x * direction.x + y * direction.y;
  const room = Math.min(maxShallowRoll, forward - depth - 0.07);
  if (room <= 0.015) return undefined;
  if (possession !== undefined) {
    const distance = Math.min(room, rollPerSecond * (possession - landing));
    return distance > 0.015
      ? { point: advance(contact, direction, distance), time: possession }
      : undefined;
  }

  // Find the first point where the fielder can get to the rolling ball.
  for (const fraction of [0.25, 0.5, 0.75, 1]) {
    const distance = room * fraction;
    const point = advance(contact, direction, distance);
    const ball = landing + Math.max(0.32, distance / rollPerSecond);
    const player = fielderTravelSeconds(touch.fielder, point, context);
    if (player <= ball || fraction === 1) return { point, time: Math.max(ball, player) };
  }
  return undefined;
}

export function fielderTravelSeconds(
  fielder: FieldingPosition,
  point: FieldPoint,
  context?: FrozenParkContext,
) {
  const start = parkFielderPoint(fielder, context);
  return reactionSeconds + Math.hypot(point.x - start.x, point.y - start.y) / fieldTravelPerSecond;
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

function isOutfielder(fielder: FieldingPosition) {
  return fielder === 'CF' || fielder === 'LF' || fielder === 'RF';
}
