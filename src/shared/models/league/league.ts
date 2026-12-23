import type { LeagueClass } from './classification.ts';
export type { LeagueClass } from './classification.ts';
import type { TeamManager } from './manager.ts';
import type { SeasonBatting, SeasonPitching, SeasonRecord } from './league-stats.ts';
import type { ClubUniform } from '#models/artwork';
import type { BattingSide, TeamLineScore } from '#models/game-result';
import type { LineupPlayer, Player, Position, ThrowingHand } from '#models/exhibition';
import type { BatterProfile, PitcherProfile, PitchRepertoire } from '#models/player-profile';
import type { RosterMoveMetadata, TemporaryEvent } from '#models/temporary-event';
import type { DefensiveAlignmentRule, MercyRule } from './playing-rules.ts';

export type SeasonPreset = 'full' | 'short' | 'quarter';
export const leaguePresets = ['continental', 'coastal'] as const;
export type LeaguePreset = (typeof leaguePresets)[number];
export const schedulingModes = ['constant', 'real-time', 'monthly'] as const;
export type SchedulingMode = (typeof schedulingModes)[number];
export type LeagueAccent = 'forest' | 'coast';
export type GamePhase = 'regular' | 'postseason';
export type ClubStyle = 'balanced' | 'contact' | 'power' | 'groundBall' | 'strikeout';

export interface LeagueTeamSummary extends ClubUniform {
  readonly revision?: number;
  readonly classification?: LeagueClass;
  readonly motto?: string;
  readonly parkId?: string | null;
  readonly parkRevision?: number | null;
  readonly seasonNumber?: number;
  readonly logoId?: string | null;
  readonly portraitCaps?: boolean;
  readonly primaryColor?: string;
  readonly secondaryColor?: string;
  readonly id: string;
  readonly name: string;
  readonly location: string;
  readonly cityId?: string;
  readonly abbreviation: string;
  readonly leagueId?: string;
  readonly timeZone?: string;
  readonly record?: SeasonRecord;
}

export interface LeagueDivision {
  readonly id: string;
  readonly name: string;
  readonly teams: readonly LeagueTeamSummary[];
}

export interface LeagueRules {
  readonly defensiveAlignment?: DefensiveAlignmentRule;
  /** Enable the midseason All-Star exhibition for this season. */
  readonly allStarGame?: boolean;
  readonly monthlyCalendar?: 'recurring-v1' | 'isle-weekly-v1' | 'isle-full-v1';
  readonly playoffSeeding?: 'wins';
  readonly playoffFormat?: 'single-division-final-three';
  readonly disengagementLimit?: 2;
  readonly emergencyPitchingMargin?: number;
  readonly regulationInnings: number;
  readonly mercyRule?: MercyRule;
  readonly generalDesignatedHitter?: boolean;
  readonly continuousBattingOrder?: boolean;
  readonly designatedHitter: boolean;
  readonly regularSeasonAutomaticRunner: boolean;
  readonly postseasonAutomaticRunner: boolean;
}

export interface SeasonLabel {
  readonly number: number;
  readonly name: string;
  readonly abbreviation: string;
}

export interface LeagueOverview {
  readonly ecosystem?: import('./ecosystem.ts').LeagueEcosystem;
  readonly classification?: LeagueClass;
  readonly motto?: string;
  readonly color?: string;
  readonly logoId?: string | null;
  readonly id: string;
  readonly name: string;
  readonly accent?: LeagueAccent;
  readonly divisions: readonly LeagueDivision[];
  readonly upcoming?: LeagueSlate;
  readonly previous?: LeagueSlate;
  readonly season: {
    readonly ecosystem?: import('./ecosystem.ts').LeagueEcosystem;
    readonly id: string;
    readonly number: number;
    readonly displayName?: string;
    readonly abbreviation?: string;
    readonly preset: SeasonPreset;
    readonly mode: SchedulingMode;
    readonly openingDate?: string;
    readonly calendarTimeZone?: string;
    readonly interleague?: boolean;
    readonly interleagueCompanions?: readonly { readonly id: string; readonly name: string }[];
    readonly rules: LeagueRules;
    readonly allStar?: {
      readonly id: string;
      readonly status: 'playing' | 'final' | 'skipped' | 'pending';
    };
    readonly schedulePublished: boolean;
    readonly offseason?: boolean;
    readonly format: LeagueSeasonFormat;
    readonly progress?: LeagueProgress;
    readonly phase?: GamePhase;
  };
}

export type LeagueScoreSlates = Pick<LeagueOverview, 'upcoming' | 'previous'>;

export interface LeagueSortInfo {
  readonly classification?: LeagueClass;
  readonly currentSlate: number;
  readonly seasonCount: number;
}

export interface LeagueDirectoryEntry extends LeagueSortInfo {
  readonly ecosystem?: import('./ecosystem.ts').LeagueEcosystem;
  readonly motto?: string;
  readonly color?: string;
  readonly logoId?: string | null;
  readonly id: string;
  readonly name: string;
  readonly accent?: LeagueAccent;
  readonly clubCount: number;
  readonly season: Pick<
    LeagueOverview['season'],
    'number' | 'displayName' | 'abbreviation' | 'preset' | 'mode' | 'progress' | 'phase'
  > & { readonly completion?: LeagueDirectoryCompletion };
}

export type LeagueDirectoryCompletion =
  | { readonly kind: 'regular'; readonly played: number; readonly total: number }
  | {
      readonly kind: 'postseason';
      readonly completedRounds: number;
      readonly totalRounds: number;
      readonly round: import('./playoffs.ts').PlayoffRound;
    }
  | { readonly kind: 'complete' };

interface NamedPlayer extends Player {
  readonly temporaryEvents?: readonly TemporaryEvent[];
  readonly firstName: string;
  readonly lastName: string;
  readonly age?: number;
}

export interface LeagueBatter extends LineupPlayer {
  readonly temporaryEvents?: readonly TemporaryEvent[];
  readonly rosterMovement?: RosterMoveMetadata;
  readonly seasonStats?: SeasonBatting | null;
  readonly firstName: string;
  readonly lastName: string;
  readonly age?: number;
  readonly position: Position;
  readonly secondaryPositions?: readonly Position[];
  readonly bats: ThrowingHand | 'switch';
  readonly throws: ThrowingHand;
  readonly battingProfile: BatterProfile & Required<Pick<BatterProfile, 'contact' | 'power'>>;
}

export interface LeaguePitcher extends NamedPlayer {
  readonly rosterMovement?: RosterMoveMetadata;
  readonly seasonStats?: SeasonPitching | null;
  readonly throws: ThrowingHand;
  readonly bats?: LineupPlayer['bats'];
  readonly battingProfile?: BatterProfile;
  readonly pitchingProfile: PitcherProfile &
    Required<Pick<PitcherProfile, 'whiff' | 'groundBallTendency'>>;
  readonly repertoire: PitchRepertoire;
}

export interface LeagueTeamDetail {
  readonly ecosystem?: import('./ecosystem.ts').LeagueEcosystem;
  readonly frontOfficeQuirks?: readonly import('../front-office.ts').FrontOfficeQuirkKey[];
  readonly cohesion?: import('../cohesion.ts').CohesionBand;
  readonly leagueName?: string;
  readonly seasonStanding?: TeamSeasonStanding;
  readonly farmAssignments?: readonly (
    | { readonly role: 'batter'; readonly player: LeagueBatter }
    | { readonly role: 'pitcher'; readonly player: LeaguePitcher }
  )[];
  readonly continuousBattingOrder?: boolean;
  readonly leagueLogo?: {
    readonly logoId?: string | null;
    readonly accent?: LeagueAccent;
    readonly color?: string;
  };
  readonly manager?: TeamManager;
  readonly coaches?: readonly import('./coach.ts').ClubCoach[];
  readonly team: LeagueTeamSummary;
  readonly divisionName: string;
  readonly park: string;
  readonly style: ClubStyle;
  readonly lineup: readonly LeagueBatter[];
  readonly rotation: readonly LeaguePitcher[];
  readonly bench: readonly LeagueBatter[];
  readonly bullpen: readonly LeaguePitcher[];
  readonly injuredList?: readonly ClubInjury[];
  readonly suspendedList?: readonly ClubInjury[];
  readonly nextGames: readonly LeagueScheduledGame[];
  readonly recentResults: readonly LeagueScheduledGame[];
}

export interface TeamSeasonStanding {
  readonly seasonName: string;
  readonly wins: number;
  readonly losses: number;
  readonly divisionName: string;
  readonly place: number;
  readonly tied: boolean;
}

export interface ClubInjury extends NamedPlayer {
  readonly position?: Position | 'P';
  readonly secondaryPositions?: readonly Position[];
  readonly gamesRemaining: number;
  readonly suspended?: boolean;
}

export interface ScheduledPitchingDecisions {
  readonly winner?: string;
  readonly loser?: string;
  readonly save?: string;
}

export interface LeagueScheduledGame {
  readonly pitcherDecisions?: ScheduledPitchingDecisions;
  readonly id: string;
  readonly slate: number;
  readonly phase: GamePhase;
  readonly scheduledAt?: number;
  readonly homeTimeZone?: string;
  readonly interleague?: boolean;
  readonly status?: LeagueGameScore;
  readonly away: LeagueTeamSummary;
  readonly home: LeagueTeamSummary;
}

export interface LeagueSlate {
  readonly number: number;
  readonly totalSlates: number;
  readonly status?: 'scheduled' | 'live' | 'final' | 'break' | 'resting';
  readonly games: readonly LeagueScheduledGame[];
}

export interface LeagueSchedulePage {
  readonly number: number;
  readonly totalPages: number;
  readonly totalSlates: number;
  readonly slates: readonly LeagueSlate[];
}

export const scheduleViews = ['past', 'current', 'upcoming'] as const;
export type ScheduleView = (typeof scheduleViews)[number];
export interface LeagueScheduleWindow extends LeagueSchedulePage {
  readonly view: ScheduleView;
}

export const slatesPerPage = 3;

export interface LeagueScheduleCalendar {
  readonly games: readonly LeagueScheduledGame[];
}

export interface LeagueScheduleList {
  readonly currentSlate: number;
  readonly slates: readonly LeagueSlate[];
}

export interface LeagueSeasonFormat {
  readonly gamesPerClub: number;
  readonly semifinalGames: number;
  readonly finalGames: number;
  readonly interleagueEligible: boolean;
}

export interface LeagueLiveScorebug {
  readonly bases: readonly [boolean, boolean, boolean];
  readonly outs: number;
  readonly pitcher?: string;
  readonly pitcherEra?: number | null;
  readonly batter?: string;
  readonly batterAverage?: number | null;
}

export interface LeagueGameScore {
  readonly liveScorebug?: LeagueLiveScorebug;
  readonly forfeitingSide?: BattingSide;
  readonly state: 'warming' | 'live' | 'final';
  readonly inning: number;
  readonly batting: BattingSide;
  readonly away: TeamLineScore;
  readonly home: TeamLineScore;
}

export interface LeagueProgress {
  readonly state: 'scheduled' | 'live' | 'break' | 'resting' | 'complete' | 'paused';
  readonly slate: number;
  readonly resumeAt?: number;
}
