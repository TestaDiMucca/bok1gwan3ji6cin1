import type { FieldPoint } from '#models/game-result';

// Offset runners from the base so the base remains visible.
export const runnerPortraitOffset = { x: -20, y: -12 } as const;

export function runnerPortraitPoint(point: FieldPoint): FieldPoint {
  return { x: point.x + runnerPortraitOffset.x, y: point.y + runnerPortraitOffset.y };
}

export function portraitOverlaps(point: FieldPoint, other: FieldPoint): boolean {
  return Math.abs(point.x - other.x) < 32 && Math.abs(point.y - other.y) < 36;
}
