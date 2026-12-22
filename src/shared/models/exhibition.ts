import type { PlayerQuirk, TemporaryModifier } from './differentiation.ts';
import type { BoxSeasonTotals } from '#models/league/league-stats';
import type { ManagerPersonalityPolicy } from '#models/league/manager';
import type { ManagerQuirkTuning } from '#models/manager-quirks';
import type { ManagerQuirk } from '#models/manager-quirks';
import type { FrozenParkContext } from '#models/park';
import type { PitchingDecisions } from './game-result.ts';
import type { ClubUniform, PlayerAppearance, PlayerArtwork } from './artwork.ts';
import type {
  BattingSide,
  GameBoxScore,
  GameLineScore,
  GamePitchEvent,
  GameEvent,
  GamePosition,
  GameResult,
  PitchEvent,
} from './game-result.ts';
import type {
  BatterProfile,
  FieldingProfile,
  PitcherProfile,
  PitchRepertoire,
  PlayerTraits,
} from './player-profile.ts';
import type { MercyRule } from './league/playing-rules.ts';

export type Position = 'C' | '1B' | '2B' | '3B' | 'SS' | 'LF' | 'CF' | 'RF' | 'DH';
export type FieldingPosition = Exclude<Position, 'DH'> | 'P';
export type ThrowingHand = 'left' | 'right';

export interface PlayerMomentum {
  readonly gameId: string;
  readonly battingHit?: boolean;
  readonly pitchingShutout?: boolean;
}

export interface CivicBoostDisplay {
  readonly supporter: string;
  readonly throughInning: number;
}

export interface Player {
  /** Frozen simulation input for future injury durations. */
  readonly injuryDurationFactor?: number;
  /** Recorded player gender for interactions that depend on it. */
  readonly gender?: 'F' | 'M';
  /** Game-only fielding adjustment derived from the active player's quirks. */
  readonly fieldingErrorScale?: number;
  /** Frozen for the current batter while the score is untied. */
  readonly groundSpeedPenalty?: number;
  readonly momentum?: PlayerMomentum;
  readonly throws?: ThrowingHand;
  readonly superUtilityActive?: boolean;
  readonly birthplace?: import('./birthplace.ts').Birthplace;
  readonly hometown?: string;
  readonly interests?: readonly string[];
  readonly pepTalk?: { readonly magnitude: number; readonly remainingInnings: number };
  readonly quirks?: readonly PlayerQuirk[];
  readonly modifiers?: readonly TemporaryModifier[];
  readonly civicBoost?: CivicBoostDisplay;
  readonly seasonAppearances?: number;
  readonly recentProduction?: number;
  readonly twoWay?: TwoWaySkill;
  readonly locale?: string;
  readonly height?: number;
  readonly weight?: number;
  readonly portrait?: PlayerArtwork;
  readonly id: string;
  readonly name: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly nickname?: string;
  readonly traits?: PlayerTraits;
  readonly fieldingProfile?: FieldingProfile;
}

export type TwoWaySkill =
  | {
      readonly role: 'pitcher';
      readonly repertoire: PitchRepertoire;
      readonly pitchingProfile: PitcherProfile;
    }
  | {
      readonly role: 'batter';
      readonly position: Position;
      readonly battingProfile: BatterProfile;
      readonly bats: ThrowingHand | 'switch';
      readonly penaltyScale: number;
    };

export interface LineupPlayer extends Player {
  readonly unfamiliarPosition?: boolean;
  readonly trainedPitcher?: boolean;
  readonly pitcherBattingFamiliarity?: number;
  readonly position: Position | 'P';
  readonly bats?: ThrowingHand | 'switch';
  readonly battingProfile?: BatterProfile;
  readonly secondaryPositions?: readonly Position[];
  readonly trainedPositions?: readonly Exclude<Position, 'DH'>[];
}

export interface OpeningLineupChange {
  readonly reason:
    | 'injury'
    | 'availability'
    | 'rest'
    | 'dhRest'
    | 'matchup'
    | 'performance'
    | 'battingOrder'
    | 'experimental';
  readonly player: Pick<Player, 'id' | 'name'>;
  readonly replaces?: Pick<Player, 'id' | 'name'>;
  readonly position: Position | 'P';
  readonly battingSlot?: number;
}

export type GamePitcher = Player &
  Pick<LineupPlayer, 'bats' | 'battingProfile' | 'trainedPitcher' | 'pitcherBattingFamiliarity'> & {
    readonly throws: ThrowingHand;
    readonly pitchingProfile?: PitcherProfile;
  };

export type AvailablePitcher = GamePitcher & {
  readonly repertoire: PitchRepertoire;
  readonly workloadRole: 'starter' | 'long' | 'short';
  readonly recentPitches?: number;
  readonly rotationProtected?: boolean;
};

export interface ExhibitionTeam extends ClubUniform {
  /** Game-only pre-pitch assignments. */
  readonly defensivePlan?: import('./game-result.ts').DefensivePlan;
  readonly coaching?: import('#models/league/coach').FrozenCoaching;
  readonly actingCoachId?: string;
  readonly classification?: import('#models/league/classification').LeagueClass;
  readonly record?: import('#models/league/league-stats').SeasonRecord;
  readonly manager?: import('#models/league/manager').ManagerIdentity | null;
  readonly managerStrategy?: import('#models/league/manager-strategy').FrozenManagerStrategy;
  readonly managerAbsent?: boolean;
  readonly intentionalWalkCareful?: number;
  readonly modifiers?: readonly TemporaryModifier[];
  readonly managerQuirks?: readonly ManagerQuirk[];
  readonly managerQuirkTuning?: ManagerQuirkTuning;
  readonly managerPersonalityPolicy?: ManagerPersonalityPolicy;
  readonly managerPitchingResearch?: Readonly<
    Record<
      string,
      { readonly opportunities: number; readonly production: number; readonly expected: number }
    >
  >;
  readonly managerResearch?: Readonly<
    Record<
      string,
      {
        readonly plateAppearances: number;
        readonly onBase: number;
        readonly slugging: number;
      }
    >
  >;
  readonly seasonNumber?: number;
  readonly portraitCaps?: boolean;
  readonly logoId?: string | null;
  readonly id: string;
  readonly leagueId?: string;
  readonly name: string;
  readonly abbreviation: string;
  readonly primaryColor?: string;
  readonly secondaryColor?: string;
  readonly lineup: readonly LineupPlayer[];
  readonly assignments?: {
    readonly battingOrder: readonly (string | null)[];
    readonly fielders: Readonly<Partial<Record<FieldingPosition, string>>>;
    readonly pitcherSlot?: number;
    readonly dh?: {
      readonly slot: number;
      readonly coveredPosition: FieldingPosition;
      readonly coveredPlayerId: string;
    };
    readonly continuousOrder?: true;
  };
  readonly openingChanges?: readonly OpeningLineupChange[];
  readonly startingPitcher: GamePitcher;
  readonly available?: {
    readonly bench: readonly LineupPlayer[];
    readonly relief: readonly AvailablePitcher[];
  };
}

export interface ExhibitionFixture {
  readonly umpire?: import('./umpire.ts').FrozenUmpire;
  readonly umpireChief?: string;
  readonly umpireChiefId?: string;
  /** Reports are keyed by the batting side and frozen before the first pitch. */
  readonly oppositionReports?: Partial<
    Record<BattingSide, import('./opposition-report.ts').OppositionReport>
  >;
  /** Private inputs for fictional discipline rules. Remove from spectator views. */
  readonly discipline?: import('./discipline.ts').FrozenDiscipline;
  readonly competitionPhase?: 'regular' | 'postseason';
  readonly gameModifier?: import('./game-modifiers.ts').GameModifier;
  readonly parkContext?: FrozenParkContext;
  readonly differentiationPolicy?: import('./differentiation.ts').DifferentiationPolicy;
  readonly differentiation?: import('./differentiation.ts').DifferentiationSwitches;
  readonly lifecycle?: 'warming' | 'wrapping';
  readonly seasonBox?: BoxSeasonTotals;
  readonly seasonBoxPhase?: 'regular' | 'postseason';
  readonly pitchingDecisions?: PitchingDecisions;
  readonly playerAppearance?: Readonly<Record<string, PlayerAppearance>>;
  readonly seed: number;
  readonly park: string;
  readonly rules: {
    readonly defensiveAlignment?: import('#models/league/playing-rules').DefensiveAlignmentRule;
    readonly regulationInnings: number;
    readonly mercyRule?: MercyRule;
    readonly designatedHitter: boolean;
    readonly generalDesignatedHitter?: boolean;
    readonly continuousBattingOrder?: boolean;
    readonly automaticRunner: boolean;
    readonly emergencyPitchingMargin?: number;
    readonly sharedReserves?: true;
    readonly disengagementLimit?: number | null;
  };
  readonly away: ExhibitionTeam;
  readonly home: ExhibitionTeam;
}

export type ExhibitionSnapshot = ExhibitionFixture &
  (
    | { readonly status: 'waiting' }
    | {
        readonly status: 'playing';
        readonly position: GamePosition;
        readonly lineScore: GameLineScore;
        readonly boxScore: GameBoxScore;
        readonly latest: GameEvent | null;
        readonly lastBallInPlay: GamePitchEvent | null;
        readonly recentPlays: readonly GameEvent[];
        readonly atBat: AtBatView;
      }
    | {
        readonly status: 'final';
        readonly result: GameResult;
        readonly position: GamePosition;
        readonly latest: GameEvent | null;
        readonly lastBallInPlay: GamePitchEvent | null;
        readonly atBat: AtBatView;
      }
    | { readonly status: 'failed' }
  );

export interface AtBatView {
  readonly batterId: string;
  readonly pitches: readonly PitchEvent[];
}

export interface ExhibitionUpdate {
  readonly snapshot: ExhibitionSnapshot;
  readonly cursor: number;
  readonly events: readonly GameEvent[];
  readonly historyAvailable?: boolean;
  readonly fieldResumeInMs?: number;
  readonly fieldInactiveDelayMs?: number;
  readonly adminModifiers?: import('./game-modifiers.ts').AdminGameModifiers;
}
