import type { BoxSeasonTotals } from '#models/league/league-stats';
import type { PitchingDecisions } from './game-result.ts';
import type { ClubUniform, PlayerAppearance, PlayerArtwork } from './artwork.ts';
import type {
  GameBoxScore,
  GameLineScore,
  GamePitchEvent,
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

export type Position = 'C' | '1B' | '2B' | '3B' | 'SS' | 'LF' | 'CF' | 'RF' | 'DH';
export type FieldingPosition = Exclude<Position, 'DH'> | 'P';
export type ThrowingHand = 'left' | 'right';

export interface Player {
  readonly locale?: string;
  readonly height?: number;
  readonly weight?: number;
  readonly portrait?: PlayerArtwork;
  readonly id: string;
  readonly name: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly traits?: PlayerTraits;
  readonly fieldingProfile?: FieldingProfile;
}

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
    'injury' | 'availability' | 'rest' | 'dhRest' | 'matchup' | 'performance' | 'battingOrder';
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
  readonly openingChanges?: readonly OpeningLineupChange[];
  readonly startingPitcher: GamePitcher;
  readonly available?: {
    readonly bench: readonly LineupPlayer[];
    readonly relief: readonly AvailablePitcher[];
  };
}

export interface ExhibitionFixture {
  readonly seasonBox?: BoxSeasonTotals;
  readonly seasonBoxPhase?: 'regular' | 'postseason';
  readonly pitchingDecisions?: PitchingDecisions;
  readonly playerAppearance?: Readonly<Record<string, PlayerAppearance>>;
  readonly seed: number;
  readonly park: string;
  readonly rules: {
    readonly regulationInnings: number;
    readonly designatedHitter: boolean;
    readonly automaticRunner: boolean;
    readonly emergencyPitchingMargin?: number;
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
        readonly latest: GamePitchEvent | null;
        readonly lastBallInPlay: GamePitchEvent | null;
        readonly recentPlays: readonly GamePitchEvent[];
        readonly atBat: AtBatView;
      }
    | {
        readonly status: 'final';
        readonly result: GameResult;
        readonly position: GamePosition;
        readonly latest: GamePitchEvent | null;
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
  readonly events: readonly GamePitchEvent[];
  readonly historyAvailable?: boolean;
}
