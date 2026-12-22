/** Each rating is relative to the world baseline, from -1 to +1. Omitted ratings are neutral. */
export interface PlayerTraits {
  readonly strength?: number;
  readonly speed?: number;
  readonly reads?: number;
  readonly riskAppetite?: number;
  readonly composure?: number;
}

export const playerTraitKeys = ['strength', 'speed', 'reads', 'riskAppetite', 'composure'] as const;

export interface FieldingProfile {
  readonly handling?: number;
  readonly arm?: number;
  readonly exchange?: number;
}

export interface BatterProfile {
  readonly zoneCoverage?: number;
  readonly contact?: number;
  readonly power?: number;
  readonly boxSetup?: number;
}

export interface PitcherProfile {
  readonly whiff?: number;
  readonly groundBallTendency?: number;
  readonly command?: number;
  readonly delivery?: number;
  readonly pitchPace?: number;
  readonly stretchPace?: number;
  readonly stamina?: number;
}
import type { PitchKind } from './game-result.ts';

export interface PitchOffering {
  readonly kind: PitchKind;
  readonly velocity: number;
  readonly usage?: number;
  /** Relative movement and deception from -1 to 1. Omission is neutral. */
  readonly quality?: number;
}

export type PitchRepertoire = readonly [PitchOffering, ...PitchOffering[]];
