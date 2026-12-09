import { baseCoordinates, startingFieldCoordinates } from '#helpers/field-layout';
import type { FieldingPosition } from '#models/exhibition';
import type { FieldPoint } from '#models/game-result';

export function projectField({ x, y }: FieldPoint, height = 0): FieldPoint {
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
