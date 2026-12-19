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
  /** Omit to retain the fixed uncaught third strike outcome. */
  readonly uncaughtThirdRace?: UncaughtThirdRaceTuning;
  /** Omit to retain the legacy steal outcome calculation. */
  readonly catcherRace?: CatcherRaceTuning;
  readonly newQuirks?: import('#data/differentiation/new-quirk-tuning').NewQuirkTuning;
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

export interface UncaughtThirdRaceTuning {
  /** Minimum recovery times for each type of loose pitch, in seconds. */
  readonly wildPitchRecoverySeconds: number;
  readonly passedBallRecoverySeconds: number;
  /** Maximum additional recovery time for a ball that travels farther. */
  readonly recoverySpreadSeconds: number;
  /** Seconds removed from recovery by a positive catcher handling rating. */
  readonly recoverySkillSeconds: number;
  /** Neutral throw flight to first, in seconds. */
  readonly throwFirstSeconds: number;
  /** Neutral time to receive the throw at first, in seconds. */
  readonly receiveFirstSeconds: number;
  /** Neutral batter time to first and seconds removed by speed. */
  readonly runnerFirstSeconds: number;
  readonly runnerSpeedSeconds: number;
  /** Maximum change in batter time in either direction, in seconds. */
  readonly runnerJitterSeconds: number;
}

export interface CatcherRaceTuning {
  /** Neutral runner time remaining at reception for steals of second or third, in seconds. */
  readonly runnerSecondSeconds: number;
  readonly runnerThirdSeconds: number;
  /** Seconds removed from the run by a positive speed or reads rating. */
  readonly runnerSpeedSeconds: number;
  readonly runnerReadSeconds: number;
  /** Seconds added for a quick delivery and removed for a long windup. */
  readonly deliverySeconds: number;
  /** Maximum random change in runner time, in seconds in either direction. */
  readonly runnerJitterSeconds: number;
  /** Neutral time to transfer and release the ball, in seconds. */
  readonly exchangeSeconds: number;
  /** Seconds removed by exchange skill or added for a wide pitch, respectively. */
  readonly exchangeSkillSeconds: number;
  readonly wideExchangeSeconds: number;
  /** Neutral throw flight times to second and third, in seconds. */
  readonly flightSecondSeconds: number;
  readonly flightThirdSeconds: number;
  /** Seconds removed from flight by arm skill. */
  readonly armSeconds: number;
  /** Neutral tag time and seconds removed by receiving skill. */
  readonly tagSeconds: number;
  readonly tagSkillSeconds: number;
  /** Chance to hold a throw when the runner leads, with an extra chance on a wide pitch. */
  readonly noThrowChance: number;
  readonly wideNoThrowChance: number;
  /** Lead in seconds that adds another base chance of holding the throw. */
  readonly clearLeadSeconds: number;
}
