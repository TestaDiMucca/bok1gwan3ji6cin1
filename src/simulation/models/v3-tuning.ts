import type { ContactPhysicsTuning, PitchMatchupTuning } from './contact-physics.ts';
import type { ForceRaceTuning, RangeFieldingTuning } from './fielding-tuning.ts';

export interface TagUpTuning {
  readonly minimumDepth: number;
  readonly attempt: number;
  readonly thrownOut: number;
  readonly maxAdjustment: number;
  readonly maxRareOdds: number;
}

export interface IncidentTuning {
  readonly pickoffAttempt: number;
  readonly pickoffOut: number;
  readonly pickoffThrowError: number;
  readonly balk: number;
  readonly delayedBalkChance?: number;
  readonly wildPitch: number;
  readonly passedBall: number;
  readonly wildPitchAirMailer: number;
  readonly offPositionMultiplier: number;
  readonly maxProbability: number;
  readonly uncaughtThirdSafe?: number;
  readonly uncaughtThirdEnabled?: boolean;
  readonly looseAdvance?: number;
  readonly looseExtraBase?: number;
  readonly looseThrownOut?: number;
  readonly doubleStealAttempt?: number;
}

export interface V3Tuning {
  readonly pitchSelection?: import('./pitch-selection-tuning.ts').PitchSelectionTuning;
  readonly hothead?: import('#simulation/differentiation/hothead').HotheadTuning;
  readonly composure?: import('#simulation/differentiation/composure').ComposureTuning;
  readonly intentionalWalk?: {
    readonly minimumInning: number;
    readonly maximumMargin: number;
    readonly minimumAdvantage: number;
    readonly probability: number;
    readonly carefulBonus: number;
  };
  readonly incidents?: IncidentTuning;
  readonly extendedQuirks?: import('#simulation/differentiation/extended/extended-quirks').ExtendedQuirkTuning;
  readonly forceRace?: ForceRaceTuning;
  readonly pitchMatchup?: PitchMatchupTuning;
  readonly contactPhysics?: ContactPhysicsTuning;
  readonly infieldFly?: { readonly dropChance: number };
  readonly caughtFoulRate?: number;
  readonly additionalTagUps?: TagUpTuning;
  readonly range: RangeFieldingTuning;
  readonly maxCommonDelta: number;
  readonly maxStealDelta: number;
  readonly maxRareOdds: number;
  readonly chaseReads: number;
  readonly commandMiss: number;
  readonly insideMissRate: number;
  readonly bodyEdge: number;
  readonly bodyHeight: number;
  readonly buntAttempt: number;
  readonly buntContact: number;
  readonly buntHit: number;
  readonly sacrificeAttempt: number;
  readonly stealSecond: { readonly attempt: number; readonly safe: number };
  readonly stealThird: { readonly attempt: number; readonly safe: number };
}
