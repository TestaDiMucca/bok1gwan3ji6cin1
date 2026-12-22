import type { FieldingPosition, Position } from './exhibition.ts';
import type { PitchKind } from './pitch-types.ts';
import type { OppositionEvidence } from './opposition-report.ts';
export type { PitchKind } from './pitch-types.ts';

export type BattingSide = 'away' | 'home';
export type PitchOutcome =
  | 'ball'
  | 'calledStrike'
  | 'swingingStrike'
  | 'foul'
  | 'foulBunt'
  | 'foulTip'
  | 'inPlay'
  | 'hitByPitch';
export type Hit = 'single' | 'double' | 'triple' | 'homeRun';
export type ContactOutcome = Hit | 'groundout' | 'flyout';
export type FairBall =
  ContactOutcome | 'lineout' | 'popout' | 'fieldersChoice' | 'doublePlay' | 'triplePlay';
export type PlayOutcome =
  | FairBall
  | 'walk'
  | 'strikeout'
  | 'hitByPitch'
  | 'foulOut'
  | 'batterInterference'
  | 'catcherInterference'
  | 'infieldFly'
  | 'sacrificeFly'
  | 'sacrificeBunt'
  | 'reachedOnError';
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
  readonly at:
    | { readonly kind: 'contact' | 'position' }
    | { readonly kind: 'base'; readonly base: BaseNumber }
    | { readonly kind: 'point'; readonly point: FieldPoint };
  readonly retires?: string;
}

export interface DefensiveAssignment {
  readonly fielder: FieldingPosition;
  readonly at: DefensiveTouch['at'];
}

export type PlayAction =
  | { readonly type: 'run'; readonly playerId: string }
  | {
      readonly type: 'out';
      readonly playerId: string;
      readonly base: BaseNumber;
      readonly kind: 'batterBeforeFirst' | 'force' | 'tag';
    };

export interface Count {
  readonly balls: number;
  readonly strikes: number;
}

export interface Pitch {
  /** Recorded quality of a knuckleball, from zero to one. */
  readonly knuckleballQuality?: number;
  readonly kind: PitchKind;
  readonly velocity: number;
  readonly x: number;
  readonly y: number;
}

export interface PitchEvent extends Pitch {
  readonly umpireCall?: import('./umpire.ts').UmpireCall;
  readonly outcome: PitchOutcome;
  readonly countBefore: Count;
  readonly intentional?: boolean;
  /** Observable bunt cues, recorded independently of the hidden plan. */
  readonly buntShown?: true;
  /** Time available to react to the visible show before delivery, in milliseconds. */
  readonly buntShowLeadMs?: number;
  readonly buntAttempt?: true;
  /** Runner observed breaking on delivery. */
  readonly runnerBreakId?: string;
  /** Whether the hindered swing also produced a playable batted ball. */
  readonly catcherInterference?: 'swing' | 'contact';
}

export interface PlateAppearanceEvent {
  readonly umpireCall?: import('./umpire.ts').UmpireCall;
  readonly umpireCalls?: readonly import('./umpire.ts').UmpireCall[];
  readonly inning: number;
  readonly batting: BattingSide;
  readonly batterId: string;
  readonly strikeoutBatterId?: string;
  readonly outcome: PlayOutcome;
  readonly intentionalWalk?: boolean;
  readonly outsRecorded: number;
  readonly scoredPlayerIds: readonly string[];
  readonly pitches: readonly PitchEvent[];
  readonly contact?: BattedBall;
  readonly runners: readonly RunnerMove[];
  readonly defense: readonly DefensiveTouch[];
  readonly actions?: readonly PlayAction[];
  /** Timed physical and appeal evidence for coordinated plays. */
  readonly liveBallRulings?: readonly LiveBallRuling[];
  readonly coverage?: readonly DefensiveAssignment[];
  readonly heldRunnerIds?: readonly string[];
  readonly uncaughtThirdStrike?: {
    readonly batterReached: boolean;
    readonly homeStealRunnerId?: string;
    readonly charge?: 'wildPitch' | 'passedBall';
  };
}

export interface LiveBallRuling {
  readonly kind:
    | 'firstTouch'
    | 'secureCatch'
    | 'possession'
    | 'earlyDeparture'
    | 'retouch'
    | 'baseTouch'
    | 'tag'
    | 'appeal'
    | 'runnerInterference'
    | 'obstruction'
    | 'spectatorInterference';
  readonly atMs: number;
  readonly playerId: string;
  readonly base?: BaseNumber;
  readonly reason?: 'retouch' | 'missedBase';
  readonly affectedPlayerId?: string;
}

export interface RunnerPlayEvent {
  readonly umpireCall?: import('./umpire.ts').UmpireCall;
  /** Times in milliseconds from pitch reception. Present for timed steal races. */
  readonly timing?: {
    readonly runnerArrivalMs: number;
    readonly exchangeMs: number;
    readonly flightMs: number;
    readonly tagMs: number;
  };
  readonly inning: number;
  readonly batting: BattingSide;
  readonly runnerId: string;
  readonly from: 1 | 2;
  readonly to: 2 | 3;
  readonly outcome: 'stolenBase' | 'caughtStealing';
  readonly thrown: boolean;
  readonly defense: readonly DefensiveTouch[];
  readonly afterPlateAppearances: number;
  readonly sequence?: number;
}

export interface RunnerRemoval {
  readonly team: BattingSide;
  readonly runnerId: string;
}

/** Ordered, recorded incident details; pitch and plate-appearance events remain separate. */
export interface IncidentDetail {
  readonly umpireCall?: import('./umpire.ts').UmpireCall;
  /** The physical failure may have no official wild-pitch or passed-ball charge. */
  readonly uncaughtThirdFailure?: 'wildPitch' | 'passedBall';
  /** Times in milliseconds from pitch reception for an uncaught third strike. */
  readonly uncaughtThirdTiming?: {
    readonly recoveryMs: number;
    readonly race?: {
      readonly exchangeMs: number;
      readonly flightMs: number;
      readonly tagMs: number;
      readonly runnerArrivalMs: number;
    };
  };
  readonly sequence?: number;
  readonly afterPlateAppearances?: number;
  readonly kind:
    | 'pickoff'
    | 'pickoffError'
    | 'balk'
    | 'wildPitch'
    | 'passedBall'
    | 'uncaughtThirdStrike'
    | 'stealHome'
    | 'obstruction';
  readonly homeStealTiming?: { readonly runnerMs: number; readonly tagMs: number };
  readonly plateBlock?: {
    readonly runnerId: string;
    readonly blockMs: number;
    readonly possessionMs: number;
  };
  readonly homeStealRunnerId?: string;
  readonly inning: number;
  readonly batting: BattingSide;
  readonly pitcherId: string;
  readonly catcherId?: string;
  readonly batterId?: string;
  readonly batterReached?: boolean;
  readonly charge?: 'wildPitch' | 'passedBall' | 'balk' | 'throwingError';
  readonly throwingError?: boolean;
  readonly errorAfterActions?: number;
  readonly actions: readonly (
    | {
        readonly type: 'advance';
        readonly runnerId: string;
        readonly from: 0 | 1 | 2 | 3;
        readonly to: 1 | 2 | 3 | 4;
      }
    | {
        readonly type: 'out';
        readonly runnerId: string;
        readonly from: 0 | 1 | 2 | 3;
        readonly at: 1 | 2 | 3 | 4;
      }
  )[];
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
  readonly fielders?: ActiveFielders;
}

export type ActiveFielders = Readonly<Partial<Record<FieldingPosition, string>>>;
export type BattingRole = Position | 'P' | 'PH' | 'PR';
export type SubstitutionReason =
  | 'workload'
  | 'command'
  | 'pitcherSlot'
  | 'pinchHit'
  | 'pinchRun'
  | 'defense'
  | 'emergencyPitcher'
  | 'injuredPitcher'
  | 'injuredPositionPlayer'
  | 'ejectedPitcher'
  | 'ejectedPositionPlayer'
  | 'reassignment'
  | 'dhLost'
  | 'doubleSwitch';

export interface GameSubstitution {
  readonly team: BattingSide;
  readonly outgoingId: string;
  readonly incomingId: string;
  readonly slot?: number;
  readonly position: BattingRole;
  readonly reason: SubstitutionReason;
}

export interface SubstitutionEvent {
  readonly sequence: number;
  readonly inning: number;
  readonly batting: BattingSide;
  readonly afterPlateAppearances: number;
  readonly changes: readonly GameSubstitution[];
}

export interface GameInjury {
  readonly sequence: number;
  readonly inning: number;
  readonly batting: BattingSide;
  readonly afterPlateAppearances: number;
  readonly side: BattingSide;
  readonly playerId: string;
  readonly role: 'pitcher' | 'batter' | 'runner' | 'fielder';
  readonly gamesOut: number;
}

export interface GameEjection {
  readonly side: BattingSide;
  readonly playerId: string;
  readonly role: 'batter' | 'pitcher' | 'runner' | 'fielder';
  readonly reason: 'arguingCall' | 'rage';
}

export interface GameEjectionEvent extends GameEjection {
  readonly sequence: number;
  readonly inning: number;
  readonly batting: BattingSide;
  readonly afterPlateAppearances: number;
}

export interface GameManagerEjection {
  readonly side: BattingSide;
  readonly managerId: string;
  readonly reason: 'afterPlayerEjection' | 'arguingCall';
  readonly actingCoachId?: string;
  readonly actingCoachName?: string;
}

export interface GameManagerEjectionEvent extends GameManagerEjection {
  readonly actingCoachId?: string;
  readonly sequence: number;
  readonly inning: number;
  readonly batting: BattingSide;
  readonly afterPlateAppearances: number;
}

/** A defensive action that occurs without delivering or counting a pitch. */
export interface GamePrePitchEvent {
  readonly type: 'prePitch';
  readonly sequence: number;
  readonly inning: number;
  readonly batting: BattingSide;
  readonly batterId: string;
  readonly pitcherId: string;
  readonly fielders: ActiveFielders;
  readonly incident: IncidentDetail;
  readonly pitch?: never;
  readonly play?: never;
  readonly runnerPlay?: never;
  readonly runnerPlays?: never;
  readonly contact?: never;
  readonly substitutions?: readonly GameSubstitution[];
  readonly runnerRemovals?: readonly RunnerRemoval[];
  readonly injuries?: readonly GameInjury[];
  readonly ejection?: never;
  readonly managerEjection?: never;
}

export interface AutomaticOutEvent {
  readonly sequence: number;
  readonly inning: number;
  readonly batting: BattingSide;
  readonly slot: number;
  readonly pitcherId: string;
  readonly afterPlateAppearances: number;
}

export interface GameAutomaticOutEvent extends AutomaticOutEvent {
  readonly type: 'automaticOut';
  readonly fielders?: ActiveFielders;
  readonly substitutions?: readonly GameSubstitution[];
  readonly runnerRemovals?: readonly RunnerRemoval[];
  readonly pitch?: never;
  readonly play?: never;
  readonly runnerPlay?: never;
  readonly runnerPlays?: never;
  readonly incident?: never;
  readonly injuries?: never;
  readonly batterId?: never;
  readonly contact?: never;
  readonly ejection?: never;
  readonly managerEjection?: never;
}

export type GameEvent = GamePitchEvent | GamePrePitchEvent | GameAutomaticOutEvent;

export interface GamePitchEvent {
  /** Pre-pitch defensive positions and first responsibilities, when recorded. */
  readonly defensivePlan?: DefensivePlan;
  readonly type?: 'pitch';
  readonly sequence: number;
  readonly inning: number;
  readonly batting: BattingSide;
  readonly batterId: string;
  readonly strikeoutBatterId?: string;
  readonly pitch: PitchEvent;
  readonly pitcherId?: string;
  readonly fielders?: ActiveFielders;
  readonly substitutions?: readonly GameSubstitution[];
  readonly runnerRemovals?: readonly RunnerRemoval[];
  readonly injuries?: readonly GameInjury[];
  readonly ejection?: GameEjection;
  readonly managerEjection?: GameManagerEjection;
  readonly play?: PlateAppearanceEvent;
  readonly runnerPlay?: RunnerPlayEvent;
  /** Additional runner plays from the same pitch, ordered after runnerPlay. */
  readonly runnerPlays?: readonly RunnerPlayEvent[];
  readonly incident?: IncidentDetail;
  readonly contact?: BattedBall;
}

export interface DefensivePlan {
  readonly alignment: 'normal' | 'shade' | 'infieldIn' | 'guardLines' | 'noDoubles' | 'doublePlay';
  readonly starts: Readonly<Record<FieldingPosition, FieldPoint>>;
  readonly coverage: Readonly<Partial<Record<BaseNumber, FieldingPosition>>>;
}

export interface FieldPoint {
  readonly x: number;
  readonly y: number;
}

/** Ball motion in field coordinates, measured in milliseconds from contact. */
export interface BallMotionSegment {
  readonly kind: 'flight' | 'roll' | 'throw' | 'carry';
  readonly from: FieldPoint;
  readonly to: FieldPoint;
  readonly startMs: number;
  readonly endMs: number;
}

export interface BattedBall extends FieldPoint {
  /** Timed batter-runner play when another runner occupies first. */
  readonly firstBaseRace?: { readonly runnerMs: number; readonly defenseMs: number };
  /** A spectator prevented a catch by reaching across the wall. */
  readonly spectatorInterference?: {
    readonly point: FieldPoint;
    readonly spectatorPoint: FieldPoint;
    readonly atMs: number;
    readonly fielder: FieldingPosition;
    readonly fielderId: string;
    readonly wouldClearWall: boolean;
  };
  /** A catcher impeded the runner before receiving the ball. */
  readonly plateBlock?: {
    readonly runnerId: string;
    readonly blockMs: number;
    readonly possessionMs: number;
  };
  /** A fair ball became dead at the boundary. */
  readonly boundary?: {
    readonly kind: 'parkRule' | 'bouncedOut' | 'lodged';
    readonly award: 2;
    readonly reference: 'timeOfPitch';
    readonly ruleName?: string;
  };
  /** A wall pickup misplay materially allowed an additional base. */
  readonly wallError?: { readonly ordinaryBases: 'single' | 'double' | 'triple' };
  /** A live wall ball followed by the batter's attempt to reach home. */
  readonly insidePark?: {
    readonly runnerHomeMs: number;
    readonly tagMs: number;
    readonly result: 'safe' | 'out';
    readonly runnerHomeTimes?: Readonly<Record<string, number>>;
  };
  /** First base responsibilities from the pre-pitch plan. */
  readonly covering?: DefensivePlan['coverage'];
  /** Force at home, timed from contact. */
  readonly obstruction?: {
    readonly fielder: FieldingPosition;
    readonly runnerId: string;
    readonly base: BaseNumber;
  };
  readonly homeRace?: {
    readonly receptionMs: number;
    readonly runnerArrivalMs: number;
  };
  /** Recorded wall interaction and clearance before any rebound. */
  readonly wall?: {
    readonly point: FieldPoint;
    readonly heightFeet: number;
    readonly wallFeet: number;
    readonly cleared: boolean;
    readonly robbed?: boolean;
  };
  /** Present only when the model can time the entire recorded defensive route. */
  readonly motion?: readonly BallMotionSegment[];
  readonly exitSpeed?: number;
  /** Timings of a force at second and optional relay, relative to contact. */
  readonly forceRace?: {
    readonly secondMs: number;
    readonly runnerSecondMs: number;
    readonly relayReleaseMs?: number;
    readonly firstMs?: number;
    readonly batterFirstMs?: number;
  };
  readonly launchAngle: number;
  readonly kind: ContactKind;
  readonly fielder?: FieldingPosition;
  readonly infieldFlyDropped?: boolean;
  /** The drop allowed a runner to advance. */
  readonly infieldFlyError?: boolean;
  /** A caught foul can also be scored as a sacrifice fly. */
  readonly foul?: boolean;
  readonly fielding?: FieldingTiming;
  /** Evidence for a sampled outcome without a timed defensive race. */
  readonly fieldingOpportunity?: {
    readonly fielder: FieldingPosition;
    readonly opportunity: FieldingOpportunity;
    readonly rollMs?: number;
  };
}

export interface FieldingOpportunity {
  readonly version: 1;
  readonly playerId?: string;
  readonly expectedOuts: number;
  readonly referenceKey?: string;
  readonly baseExpectedOuts?: number;
}

/** Elapsed milliseconds from contact. */
export interface FieldingTiming {
  readonly opportunity?: FieldingOpportunity;
  readonly fielder: FieldingPosition;
  readonly reactionMs: number;
  readonly arrivalMs: number;
  readonly ballArrivalMs: number;
  /** Full ground-roll duration before interception. */
  readonly rollMs?: number;
  readonly possessionMs?: number;
  readonly releaseMs?: number;
  readonly throwArrivalMs?: number;
  readonly runnerArrivalMs?: number;
  /** Unadjusted batter-runner arrival for a timed first-base ruling. */
  readonly physicalRunnerArrivalMs?: number;
  readonly misplay?: 'muff' | 'throw';
  /** Wrong base selected on a throwing error. */
  readonly wrongThrowBase?: 2 | 3;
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
  readonly intentionalWalks?: number;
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
  readonly wildPitches?: number;
  readonly balks?: number;
  readonly pickoffs?: number;
}

export interface TeamBoxScore extends TeamLineScore {
  readonly fieldingReference?: 1;
  readonly fieldingDoublePlays?: number;
  readonly fielding?: readonly FieldingLine[];
  readonly fairContacts: number;
  readonly groundBalls: number;
  readonly batting: readonly BattingLine[];
  readonly pitching: PitchingLine;
  readonly pitchingAppearances?: readonly PitchingAppearance[];
  readonly battingOrder?: readonly BattingAppearance[];
  readonly details?: {
    readonly scoringVersion?: 2 | 3 | 4 | 5;
    readonly batting: Readonly<Record<string, BatterBoxDetails>>;
    readonly pitching: Readonly<Partial<PitcherBoxDetails>>;
    readonly risp?: { readonly hits: number; readonly atBats: number };
    readonly leftOnBase?: number;
  };
}

export interface PitchingAppearance extends PitchingLine {
  readonly playerId: string;
  readonly started: boolean;
  readonly details: PitcherBoxDetails;
}

export interface BattingAppearance {
  readonly playerId: string;
  readonly slot: number;
  readonly roles: readonly BattingRole[];
}

export interface GameBoxScore extends GameLineScore {
  readonly away: TeamBoxScore;
  readonly home: TeamBoxScore;
}

export interface PitchingDecisions {
  readonly winningPitcherId: string;
  readonly losingPitcherId: string;
  readonly savePitcherId?: string;
  readonly holdPitcherIds: readonly string[];
}

export type NotablePlayKind =
  'doublePlay' | 'triplePlay' | 'cycle' | 'shutout' | 'noHitter' | 'perfectGame';

export interface NotablePlay {
  readonly kind: NotablePlayKind;
  readonly side: BattingSide;
  readonly teamId: string;
  readonly sequence: number;
  readonly inning: number;
  readonly playerId?: string;
  readonly pitcherIds?: readonly string[];
}

export interface NotableGameTracking {
  readonly status: 'complete' | 'forfeit';
  readonly fieldersComplete: boolean;
  readonly plays: readonly NotablePlay[];
}

export interface GameResult extends GameBoxScore {
  readonly umpireCalls?: readonly import('./umpire.ts').UmpireCall[];
  readonly umpireArguments?: readonly import('./umpire.ts').UmpireArgument[];
  readonly forfeit?: GameForfeit;
  readonly oppositionEvidence?: Readonly<
    Record<BattingSide, Readonly<Record<string, OppositionEvidence>>>
  >;
  readonly plays: readonly PlateAppearanceEvent[];
  readonly automaticOuts?: readonly AutomaticOutEvent[];
  readonly runnerPlays?: readonly RunnerPlayEvent[];
  readonly incidents?: readonly IncidentDetail[];
  readonly substitutions?: readonly SubstitutionEvent[];
  readonly injuries?: readonly GameInjury[];
  readonly ejections?: readonly GameEjectionEvent[];
  readonly managerEjections?: readonly GameManagerEjectionEvent[];
}

export interface GameForfeit {
  readonly losingSide: BattingSide;
  readonly inning: number;
  readonly stage: 'pregame' | 'inGame';
  readonly countsStats: boolean;
}

export interface FieldingLine {
  readonly opportunities?: {
    readonly version: 1;
    readonly count: number;
    readonly expectedOuts: number;
    readonly outs: number;
    readonly chances?: number;
    readonly errors?: number;
  };
  readonly stolenBasesAllowed?: number;
  readonly catcherCaughtStealing?: number;
  readonly playerId: string;
  readonly position: FieldingPosition | 'DH';
  readonly games: number;
  readonly starts: number;
  readonly outs: number;
  readonly putouts: number;
  readonly assists: number;
  readonly errors: number;
  readonly doublePlays: number;
  readonly passedBalls?: number;
}
