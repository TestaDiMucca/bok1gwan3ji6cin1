import type { BattedBall, FieldPoint } from '#models/game-result';
import { boundaryDistance, layoutWall } from '#helpers/parks/layout';
import type { FrozenParkContext } from '#models/park';
import {
  modeledContactDistanceFeet,
  wallDistanceFeet,
  wallHeightFeet,
} from '#helpers/parks/geometry';

// Treat contact at the top of the wall as a wall hit.
const clearanceToleranceFeet = 0.05;
// Limit the arc to the supported launch angles and avoid invalid flight heights.
const maximumLaunchDegrees = 85;
// A neutral wall removes horizontal speed from a rebound.
const reboundSpeedRatio = 0.45;
const gravityFeetPerSecondSquared = 32.174;
// Keep a rebound within the modeled warning-track area.
const maximumReboundFeet = 45;

/** A reach must cross the wall top and intersect a catchable ball. */
export function spectatorCanReach(
  distanceToWallFeet: number,
  ballHeightFeet: number,
  wallHeight: number,
  reachFeet: number,
) {
  if (distanceToWallFeet < 0 || ballHeightFeet < 0 || reachFeet <= 0) return false;
  return Math.hypot(distanceToWallFeet, Math.abs(ballHeightFeet - wallHeight)) <= reachFeet;
}

export function flightHeightFeet(distance: number, carry: number, launch: number): number {
  if (
    !Number.isFinite(distance + carry + launch) ||
    carry <= 0 ||
    distance <= 0 ||
    distance >= carry
  )
    return 0;
  const angle = (Math.max(0, Math.min(maximumLaunchDegrees, launch)) * Math.PI) / 180;
  return Math.max(0, Math.tan(angle) * distance * (1 - distance / carry));
}

/** Find the first wall crossing on the sampled flight. */
export function wallEncounter(contact: BattedBall, park: FrozenParkContext, flightMs: number) {
  if (!park.wallHeights || contact.kind === 'groundBall' || contact.kind === 'popup') return;
  const carry = modeledContactDistanceFeet(contact, park);
  const section = layoutWall(park, contact).section;
  const wall =
    park.layout && !park.layout.legacyWalls
      ? boundaryDistance(park, contact)
      : wallDistanceFeet(park.wallDistances, contact);
  if (!Number.isFinite(carry + flightMs) || carry < wall || wall <= 0 || flightMs <= 0) return;
  const fraction = wall / carry;
  const point = { x: contact.x * fraction, y: contact.y * fraction };
  const height = flightHeightFeet(wall, carry, contact.launchAngle);
  const { virtual, top } = wallProperties(park, section, point);
  return {
    point,
    height,
    top,
    atMs: flightMs * fraction,
    clears: virtual || height > top + clearanceToleranceFeet,
    ...(section && !park.layout?.legacyWalls && { section, virtual }),
  };
}

/** Reflect the horizontal path about the local wall normal. */
export function wallRebound(
  contact: BattedBall,
  park: FrozenParkContext,
  wall: NonNullable<ReturnType<typeof wallEncounter>>,
  flightMs: number,
): { point: FieldPoint; endMs: number } {
  const angle = Math.atan2(contact.x, contact.y);
  const onWall = (direction: number) => {
    const distance = wallDistanceFeet(park.wallDistances, {
      x: Math.sin(direction),
      y: Math.cos(direction),
    });
    return { x: Math.sin(direction) * distance, y: Math.cos(direction) * distance };
  };
  const a = onWall(angle - 0.001);
  const b = onWall(angle + 0.001);
  const nx = b.y - a.y;
  const ny = a.x - b.x;
  const norm = Math.hypot(nx, ny) || 1;
  const normal =
    park.layout?.anchors && !park.layout.legacyWalls
      ? layoutWall(park, contact).normal
      : { x: nx / norm, y: ny / norm };
  const incoming = { x: Math.sin(angle), y: Math.cos(angle) };
  const dot = incoming.x * normal.x + incoming.y * normal.y;
  const reflected = { x: incoming.x - 2 * dot * normal.x, y: incoming.y - 2 * dot * normal.y };
  const seconds = Math.sqrt((2 * Math.max(0, wall.height)) / gravityFeetPerSecondSquared);
  const speed = modeledContactDistanceFeet(contact, park) / (flightMs / 1000);
  // Materials retain this share of the neutral rebound speed.
  const material = wall.section?.material;
  const retention =
    material === 'wood' ? 0.7 : material === 'masonry' ? 0.85 : material === 'padding' ? 0.5 : 1;
  const length = Math.min(maximumReboundFeet, speed * reboundSpeedRatio * seconds) * retention;
  const location =
    park.layout?.anchors && !park.layout.legacyWalls
      ? layoutWall(park, contact).point
      : onWall(angle);
  const end = { x: location.x + reflected.x * length, y: location.y + reflected.y * length };
  const neutral = wallDistanceFeet(park.policy.neutralWalls, end);
  return {
    point: { x: end.x / neutral, y: end.y / neutral },
    endMs: wall.atMs + seconds * 1000,
  };
}

function wallProperties(
  park: FrozenParkContext,
  section: ReturnType<typeof layoutWall>['section'],
  point: FieldPoint,
) {
  const modern = Boolean(park.layout && !park.layout.legacyWalls);
  const virtual = modern && (section?.type === 'treeline' || section?.type === 'open');
  const top = (modern ? section?.height : undefined) ?? wallHeightFeet(park.wallHeights!, point);
  return { virtual, top };
}

/** Reflect a rolling ball at the same physical section used for airborne contact. */
export function groundWallRebound(
  contact: BattedBall,
  park: FrozenParkContext,
  remaining: number,
  atMs: number,
  rollMs: number,
) {
  const wall = layoutWall(park, contact);
  const angle = Math.atan2(contact.x, contact.y);
  const incoming = { x: Math.sin(angle), y: Math.cos(angle) };
  const dot = incoming.x * wall.normal.x + incoming.y * wall.normal.y;
  const material = wall.section?.material;
  const retention =
    material === 'wood' ? 0.7 : material === 'masonry' ? 0.85 : material === 'padding' ? 0.5 : 1;
  const length = Math.min(maximumReboundFeet, remaining * reboundSpeedRatio) * retention;
  const end = {
    x: wall.point.x + (incoming.x - 2 * dot * wall.normal.x) * length,
    y: wall.point.y + (incoming.y - 2 * dot * wall.normal.y) * length,
  };
  const neutral = wallDistanceFeet(park.policy.neutralWalls, end);
  return {
    point: { x: end.x / neutral, y: end.y / neutral },
    endMs: atMs + Math.max(1, ((rollMs - atMs) * length) / remaining),
  };
}
