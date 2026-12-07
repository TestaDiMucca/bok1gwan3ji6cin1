import type { FieldingPosition } from './exhibition.ts';

export type BattingSide = 'away' | 'home';
export type PitchKind = 'fastball' | 'slider' | 'curveball' | 'changeup';
export type PitchOutcome = 'ball' | 'calledStrike' | 'swingingStrike' | 'foul' | 'inPlay' | 'hitByPitch';
export type Hit = 'single' | 'double' | 'triple' | 'homeRun';
export type ContactOutcome = Hit | 'groundout' | 'flyout';
export type FairBall = ContactOutcome | 'lineout' | 'popout' | 'fieldersChoice' | 'doublePlay';
export type PlayOutcome = FairBall | 'walk' | 'strikeout' | 'hitByPitch' | 'sacrificeFly' | 'sacrificeBunt' | 'reachedOnError';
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
  readonly at: { readonly kind: 'contact' | 'position' } | { readonly kind: 'base'; readonly base: BaseNumber }
    | { readonly kind: 'point'; readonly point: FieldPoint };
  readonly retires?: string;
}

export interface DefensiveAssignment {
  readonly fielder: FieldingPosition;
  readonly at: DefensiveTouch['at'];
}

export type PlayAction =
  | { readonly type: 'run'; readonly playerId: string }
  | { readonly type: 'out'; readonly playerId: string; readonly base: BaseNumber; readonly kind: 'batterBeforeFirst' | 'force' | 'tag' };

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
  readonly actions?: readonly PlayAction[];
  readonly coverage?: readonly DefensiveAssignment[];
  readonly heldRunnerIds?: readonly string[];
}

export interface RunnerPlayEvent {
  readonly inning: number;
  readonly batting: BattingSide;
  readonly runnerId: string;
  readonly from: 1 | 2;
  readonly to: 2 | 3;
  readonly outcome: 'stolenBase' | 'caughtStealing';
  readonly thrown: boolean;
  readonly defense: readonly DefensiveTouch[];
  readonly afterPlateAppearances: number;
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
  readonly runnerPlay?: RunnerPlayEvent;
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
  readonly fielding?: FieldingTiming;
}

/** Elapsed milliseconds from contact. */
export interface FieldingTiming {
  readonly fielder: FieldingPosition;
  readonly reactionMs: number;
  readonly arrivalMs: number;
  readonly ballArrivalMs: number;
  readonly possessionMs?: number;
  readonly releaseMs?: number;
  readonly throwArrivalMs?: number;
  readonly runnerArrivalMs?: number;
  readonly misplay?: 'muff';
  readonly ordinaryOut?: 'groundout' | 'flyout' | 'lineout';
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

export interface BatterBoxDetails {
  readonly doubles: number;
  readonly triples: number;
  readonly homeRuns: number;
  readonly totalBases: number;
  readonly plateAppearances?: number;
  readonly hitByPitch?: number;
  readonly sacrificeFlies?: number;
  readonly sacrificeBunts?: number;
  readonly groundedIntoDoublePlay?: number;
  readonly stolenBases?: number;
  readonly caughtStealing?: number;
}

export interface PitcherBoxDetails {
  readonly strikes: number;
  readonly battersFaced: number;
  readonly homeRunsAllowed: number;
  readonly groundOuts: number;
  readonly airOuts: number;
  readonly earnedRuns?: number;
  readonly hitBatters?: number;
}

export interface TeamBoxScore extends TeamLineScore {
  readonly fairContacts: number;
  readonly groundBalls: number;
  readonly batting: readonly BattingLine[];
  readonly pitching: PitchingLine;
  readonly details?: {
    readonly scoringVersion?: 2;
    readonly batting: Readonly<Record<string, BatterBoxDetails>>;
    readonly pitching: Readonly<Partial<PitcherBoxDetails>>;
    readonly risp?: { readonly hits: number; readonly atBats: number };
    readonly leftOnBase?: number;
  };
}

export interface GameBoxScore extends GameLineScore {
  readonly away: TeamBoxScore;
  readonly home: TeamBoxScore;
}

export interface GameResult extends GameBoxScore {
  readonly plays: readonly PlateAppearanceEvent[];
  readonly runnerPlays?: readonly RunnerPlayEvent[];
}
