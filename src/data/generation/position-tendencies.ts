import type { Position } from '#models/exhibition';

interface PositionTendencies {
  readonly contact?: number;
  readonly power?: number;
  readonly strength?: number;
  readonly speed?: number;
  readonly reads?: number;
  readonly handling?: number;
  readonly arm?: number;
}

// Shift the centers of generated ratings by position. Individual draws still overlap heavily.
export const positionTendencies = {
  C: { contact: -0.04, power: 0.03, speed: -0.12, reads: 0.05, handling: 0.04, arm: 0.04 },
  '1B': { contact: 0.02, power: 0.1, strength: 0.04, speed: -0.1 },
  '2B': { contact: 0.08, power: -0.05, speed: 0.05, reads: 0.05, handling: 0.03 },
  '3B': { power: 0.06, strength: 0.03, arm: 0.07 },
  SS: { contact: 0.06, power: -0.05, speed: 0.06, reads: 0.06, handling: 0.04, arm: 0.04 },
  LF: { power: 0.05, speed: -0.02 },
  CF: { contact: 0.04, speed: 0.1, reads: 0.05 },
  RF: { power: 0.06, arm: 0.07 },
  DH: { power: 0.08, strength: 0.03, speed: -0.06, handling: -0.04 },
} as const satisfies Record<Position, PositionTendencies>;

export type { PositionTendencies };
