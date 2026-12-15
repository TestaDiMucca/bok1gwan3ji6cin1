import type { PitchKind } from '#models/game-result';

export interface PitchMatchupTuning {
  readonly platoonContact: number;
  readonly coverageContact: number;
  readonly coverageSwing: number;
  readonly velocityContactPerMph: number;
  readonly velocitySwingPerMph: number;
  readonly velocityWindow: number;
  readonly referenceVelocity: Readonly<Partial<Record<PitchKind, number>>>;
}

export interface ContactPhysicsTuning {
  readonly referenceExitSpeed: number;
  readonly exitSpeedSpread: number;
  readonly powerEffect: number;
  readonly minimumExitSpeed: number;
  readonly minimumHomeRunExitSpeed: number;
  readonly maximumExitSpeed: number;
  readonly distancePerMph: number;
  readonly groundTimePerMph: number;
  readonly extraBaseRaceChance: number;
}
