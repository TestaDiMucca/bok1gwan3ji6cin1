import type { Weights } from '#helpers/random';
import type { ContactOutcome, PitchKind } from '#models/game-result';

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
