import type { FieldingPosition } from '#models/exhibition';
import type { FieldPoint } from '#models/game-result';

export function projectField({ x, y }: FieldPoint, height = 0): FieldPoint {
  return { x: 320 + x * 345 + y * 34, y: 434 - y * 260 - height * 275 };
}

export const homePlate = projectField({ x: 0, y: 0 });
export const mound = projectField({ x: 0, y: 0.265 });

export const fieldBases = [
  homePlate,
  projectField({ x: 0.235, y: 0.235 }),
  projectField({ x: 0, y: 0.47 }),
  projectField({ x: -0.235, y: 0.235 }),
  homePlate,
] as const;

export const fielders: Readonly<Record<FieldingPosition, FieldPoint>> = {
  P: mound,
  C: projectField({ x: 0, y: -0.11 }),
  '1B': projectField({ x: 0.28, y: 0.31 }),
  '2B': projectField({ x: 0.16, y: 0.47 }),
  SS: projectField({ x: -0.18, y: 0.47 }),
  '3B': projectField({ x: -0.28, y: 0.31 }),
  LF: projectField({ x: -0.47, y: 0.75 }),
  CF: projectField({ x: 0, y: 0.85 }),
  RF: projectField({ x: 0.47, y: 0.75 }),
};
