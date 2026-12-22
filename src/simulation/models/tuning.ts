import type { DifferentiationSwitches } from '#models/differentiation';
import type { Weights } from '#helpers/random';
import type { ContactOutcome, PitchKind } from '#models/game-result';
import type { V3Tuning } from './v3-tuning.ts';
import type { StaffTuning } from './manager-policy.ts';
import type { InjuryTuning } from './injury-tuning.ts';
import type { LineupPolicy } from './lineup-policy.ts';

// The standard repertoire has defaults. Additional pitch types can use the catalog fallback.
type PitchWeights = Readonly<
  Record<'fastball' | 'slider' | 'curveball' | 'changeup', number> &
    Partial<Record<PitchKind, number>>
>;

export interface PitchingTuning {
  readonly mix: PitchWeights;
  readonly zoneRate: number;
  readonly zoneRateScale?: number;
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
  readonly contactByPitch: PitchWeights;
  readonly foulRate: number;
}

export interface PlayerRatingTuning {
  readonly batterContact: number;
  readonly pitcherWhiff: number;
  readonly batterPower: number;
  readonly pitcherGroundBall: number;
}

export interface PitcherBattingTuning {
  readonly batting: Pick<
    BatterTuning,
    'zoneContactRate' | 'chaseContactRate' | 'zoneSwingRate' | 'chaseSwingRate'
  >;
  readonly zoneRateBoost: number;
  readonly buntAttemptScale: number;
  readonly fairBall: Weights<ContactOutcome>;
}

export interface SimulationTuning {
  readonly umpire?: import('./umpire-policy.ts').UmpirePolicy;
  readonly parkLayout?: 1;
  readonly discipline?: true;
  readonly catcher?: import('#simulation/decisions/catchers/guidance').CatcherGuidanceTuning;
  readonly managerStrategy?: import('#models/league/manager-strategy').ManagerStrategyTuning;
  readonly managerQuirkTuning?: import('#models/manager-quirks').ManagerQuirkTuning;
  readonly gameModifiers?: import('#models/game-modifiers').GameModifierPolicy;
  readonly differentiation?: DifferentiationSwitches;
  readonly lineup?: LineupPolicy;
  readonly staff?: StaffTuning;
  readonly injuries?: InjuryTuning;
  readonly pitching: PitchingTuning;
  readonly batter: BatterTuning;
  readonly fairBall: Weights<ContactOutcome>;
  readonly contact: ContactTuning;
  readonly fielding: { readonly forceSecondRate: number };
  readonly ratings: PlayerRatingTuning;
  readonly advanced?: AdvancedPlayTuning;
  readonly v3?: V3Tuning;
  readonly pitcherBatting?: PitcherBattingTuning;
}

export interface AdvancedPlayTuning {
  readonly advanceForcedRunnersOnGroundout?: boolean;
  readonly triplePlay?: number;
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
  readonly airCarry?: number;
  readonly profiles: Readonly<
    Record<
      ContactOutcome,
      {
        readonly angle: readonly [number, number];
        readonly distance: readonly [number, number];
      }
    >
  >;
  readonly lineDriveAngle: number;
  readonly flyBallAngle: number;
  readonly popupAngle: number;
  readonly popupRange: number;
}
