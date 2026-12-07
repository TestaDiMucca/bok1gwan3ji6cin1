import type { Weights } from '#helpers/random';
import type { ContactOutcome, PitchKind } from '#models/game-result';
import type { V3Tuning } from './v3-tuning.ts';

export interface PitchingTuning {
  readonly mix: Readonly<Record<PitchKind, number>>;
  readonly zoneRate: number;
  readonly threeBallZoneBoost: number;
  readonly chaseWidth: number;
  readonly velocitySpread: number;
}

export interface BatterTuning {
  readonly zoneSwingRate: number;
  readonly chaseSwingRate: number;
  readonly twoStrikeSwingBoost: number;
  readonly zoneContactRate: number;
  readonly chaseContactRate: number;
  readonly contactByPitch: Readonly<Record<PitchKind, number>>;
  readonly foulRate: number;
}

export interface PlayerRatingTuning {
  readonly batterContact: number;
  readonly pitcherWhiff: number;
  readonly batterPower: number;
  readonly pitcherGroundBall: number;
}

export interface SimulationTuning {
  readonly pitching: PitchingTuning;
  readonly batter: BatterTuning;
  readonly fairBall: Weights<ContactOutcome>;
  readonly contact: ContactTuning;
  readonly fielding: { readonly forceSecondRate: number };
  readonly ratings: PlayerRatingTuning;
  readonly advanced?: AdvancedPlayTuning;
  readonly v3?: V3Tuning;
}

export interface AdvancedPlayTuning {
  readonly doublePlay: number;
  readonly forceAtSecond: number;
  readonly forceAtThird: number;
  readonly forceAtHome: number;
  readonly advancingGroundout: number;
  readonly scoreFromSecondOnSingle: number;
  readonly firstToThirdOnSingle: number;
  readonly scoreFromFirstOnDouble: number;
  readonly outfieldAssist: number;
  readonly extraBaseTwoOutBoost: number;
}

export interface ContactTuning {
  readonly profiles: Readonly<Record<ContactOutcome, {
    readonly angle: readonly [number, number];
    readonly distance: readonly [number, number];
  }>>;
  readonly lineDriveAngle: number;
  readonly flyBallAngle: number;
  readonly popupAngle: number;
  readonly popupRange: number;
}
