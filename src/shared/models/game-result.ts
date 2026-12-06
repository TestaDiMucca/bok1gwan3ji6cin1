import type { FieldingPosition } from './exhibition.ts';

export type BattingSide = 'away' | 'home';
export type PitchKind = 'fastball' | 'slider' | 'curveball' | 'changeup';
export type PitchOutcome = 'ball' | 'calledStrike' | 'swingingStrike' | 'foul' | 'inPlay';
export type Hit = 'single' | 'double' | 'triple' | 'homeRun';
export type ContactOutcome = Hit | 'groundout' | 'flyout';
export type FairBall = ContactOutcome | 'lineout' | 'popout' | 'fieldersChoice';
export type PlayOutcome = FairBall | 'walk' | 'strikeout';
export type ContactKind = 'groundBall' | 'lineDrive' | 'flyBall' | 'popup';
export type BaseNumber = 1 | 2 | 3 | 4;

export interface RunnerMove {
  readonly playerId: string;
  readonly from: 0 | 1 | 2 | 3;
  readonly to: BaseNumber;
  readonly result: 'safe' | 'out' | 'run';
}

export interface BaseRetirement {
  readonly playerId: string;
  readonly base: BaseNumber;
}

export interface DefensiveTouch {
  readonly fielder: FieldingPosition;
  readonly at: { readonly kind: 'contact' | 'position' } | { readonly kind: 'base'; readonly base: BaseNumber };
  readonly retires?: string;
}

export interface Count {
  readonly balls: number;
  readonly strikes: number;
}

export interface Pitch {
  readonly kind: PitchKind;
  readonly velocity: number;
  readonly x: number;
  readonly y: number;
}

export interface PitchEvent extends Pitch {
  readonly outcome: PitchOutcome;
  readonly countBefore: Count;
}

export interface PlateAppearanceEvent {
  readonly inning: number;
  readonly batting: BattingSide;
  readonly batterId: string;
  readonly outcome: PlayOutcome;
  readonly outsRecorded: number;
  readonly scoredPlayerIds: readonly string[];
  readonly pitches: readonly PitchEvent[];
  readonly contact?: BattedBall;
  readonly runners: readonly RunnerMove[];
  readonly defense: readonly DefensiveTouch[];
}

export interface GamePosition {
  readonly inning: number;
  readonly batting: BattingSide;
  readonly batterId: string;
  readonly count: Count;
  readonly outs: number;
  readonly bases: readonly [string | null, string | null, string | null];
  readonly runs: Readonly<Record<BattingSide, number>>;
}

export interface GamePitchEvent {
  readonly sequence: number;
  readonly inning: number;
  readonly batting: BattingSide;
  readonly batterId: string;
  readonly pitch: PitchEvent;
  readonly play?: PlateAppearanceEvent;
  readonly contact?: BattedBall;
}

export interface FieldPoint {
  readonly x: number;
  readonly y: number;
}

export interface BattedBall extends FieldPoint {
  readonly launchAngle: number;
  readonly kind: ContactKind;
  readonly fielder?: FieldingPosition;
}

export interface BattingLine {
  readonly playerId: string;
  readonly atBats: number;
  readonly runs: number;
  readonly hits: number;
  readonly runsBattedIn: number;
  readonly walks: number;
  readonly strikeouts: number;
}

export interface PitchingLine {
  readonly outs: number;
  readonly hits: number;
  readonly runs: number;
  readonly walks: number;
  readonly strikeouts: number;
  readonly pitches: number;
}

export interface TeamLineScore {
  readonly innings: readonly (number | null)[];
  readonly runs: number;
  readonly hits: number;
  readonly errors: number;
}

export interface GameLineScore {
  readonly away: TeamLineScore;
  readonly home: TeamLineScore;
}

export interface TeamBoxScore extends TeamLineScore {
  readonly fairContacts: number;
  readonly groundBalls: number;
  readonly batting: readonly BattingLine[];
  readonly pitching: PitchingLine;
}

export interface GameBoxScore extends GameLineScore {
  readonly away: TeamBoxScore;
  readonly home: TeamBoxScore;
}

export interface GameResult extends GameBoxScore {
  readonly plays: readonly PlateAppearanceEvent[];
}
