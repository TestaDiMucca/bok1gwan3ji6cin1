import type { FieldingPosition } from '#models/exhibition';
import type { BaseNumber, FieldPoint } from '#models/game-result';

export const baseCoordinates: Readonly<Record<BaseNumber, FieldPoint>> = {
  1: { x: 0.235, y: 0.235 },
  2: { x: 0, y: 0.47 },
  3: { x: -0.235, y: 0.235 },
  4: { x: 0, y: 0 },
};

export const startingFieldCoordinates: Readonly<Record<FieldingPosition, FieldPoint>> = {
  P: { x: 0, y: 0.265 },
  C: { x: 0, y: -0.11 },
  '1B': { x: 0.28, y: 0.31 },
  '2B': { x: 0.16, y: 0.47 },
  SS: { x: -0.18, y: 0.47 },
  '3B': { x: -0.28, y: 0.31 },
  LF: { x: -0.47, y: 0.75 },
  CF: { x: 0, y: 0.85 },
  RF: { x: 0.47, y: 0.75 },
};
