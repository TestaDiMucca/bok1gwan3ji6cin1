import type { GameBoxScore, GameLineScore, GamePitchEvent, GamePosition, GameResult, PitchEvent } from './game-result.ts';
import type { BatterProfile, FieldingProfile, PitcherProfile, PlayerTraits } from './player-profile.ts';

export type Position = 'C' | '1B' | '2B' | '3B' | 'SS' | 'LF' | 'CF' | 'RF' | 'DH';
export type FieldingPosition = Exclude<Position, 'DH'> | 'P';
export type ThrowingHand = 'left' | 'right';

export interface Player {
  readonly id: string;
  readonly name: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly traits?: PlayerTraits;
  readonly fieldingProfile?: FieldingProfile;
}

export interface LineupPlayer extends Player {
  readonly position: Position;
  readonly bats?: ThrowingHand | 'switch';
  readonly battingProfile?: BatterProfile;
}

export interface ExhibitionTeam {
  readonly id: string;
  readonly name: string;
  readonly abbreviation: string;
  readonly lineup: readonly LineupPlayer[];
  readonly startingPitcher: Player & { readonly throws: ThrowingHand; readonly pitchingProfile?: PitcherProfile };
}

export interface ExhibitionFixture {
  readonly seed: number;
  readonly park: string;
  readonly rules: {
    readonly regulationInnings: number;
    readonly designatedHitter: boolean;
    readonly automaticRunner: boolean;
  };
  readonly away: ExhibitionTeam;
  readonly home: ExhibitionTeam;
}

export type ExhibitionSnapshot = ExhibitionFixture & (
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
