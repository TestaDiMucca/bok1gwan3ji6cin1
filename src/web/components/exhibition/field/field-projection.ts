import { baseCoordinates, startingFieldCoordinates } from '#helpers/field-layout';
import type { FieldingPosition } from '#models/exhibition';
import type { DefensivePlan, FieldPoint } from '#models/game-result';
import type { FrozenParkContext } from '#models/park';
import { parkFielderPoint } from '#helpers/parks/geometry';

export function projectField({ x, y }: FieldPoint, height = 0): FieldPoint {
  const radius = Math.hypot(x, y);
  // Keep the infield fixed and distant walls/flight endpoints inside the same camera.
  const scale = radius > 1 ? (1 + 0.15 * Math.tanh((radius - 1) / 0.15)) / radius : 1;
  x *= scale;
  y *= scale;
  return { x: 320 + x * 345 + y * 34, y: 434 - y * 260 - height * 275 };
}

export const homePlate = projectField(baseCoordinates[4]);
export const mound = projectField(startingFieldCoordinates.P);

export const fieldBases = [
  homePlate,
  projectField(baseCoordinates[1]),
  projectField(baseCoordinates[2]),
  projectField(baseCoordinates[3]),
  homePlate,
] as const;

export const fielders = Object.fromEntries(
  Object.entries(startingFieldCoordinates).map(([position, point]) => [
    position,
    projectField(point),
  ]),
) as Readonly<Record<FieldingPosition, FieldPoint>>;

export function projectedFielders(
  context?: FrozenParkContext,
  plan?: DefensivePlan,
): typeof fielders {
  if (!context && !plan) return fielders;
  return Object.fromEntries(
    (Object.keys(fielders) as FieldingPosition[]).map((position) => [
      position,
      projectField(plan?.starts[position] ?? parkFielderPoint(position, context)),
    ]),
  ) as typeof fielders;
}
