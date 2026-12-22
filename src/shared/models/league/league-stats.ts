import type { ScoutingReport } from '#models/scouting';
import type { PlayerQuirk } from '#models/differentiation';
import type { PlayerArtwork } from '#models/artwork';
import type { BattingLine, FieldingLine, PitchingLine } from '#models/game-result';
import type { GamePhase, LeagueTeamSummary, SchedulingMode, SeasonLabel } from './league.ts';
import type { PlayoffSeed } from './playoffs.ts';
import type { Position, ThrowingHand } from '#models/exhibition';
import type { PlayerTraits } from '#models/player-profile';
import type { LeagueClass } from './classification.ts';

export interface PitcherRecord {
  readonly wins: number;
  readonly losses: number;
  readonly saves: number;
  readonly holds: number;
}

export interface BoxSeasonPlayer {
  readonly batting: CareerBatting | null;
  readonly pitching: CareerPitching | null;
  readonly pitchingRecord?: PitcherRecord;
  readonly pitchingRecordPartial?: boolean;
}

export type BoxSeasonTotals = Readonly<Record<string, BoxSeasonPlayer>>;

export interface SeasonRecord {
  readonly wins: number;
  readonly losses: number;
}

export interface ClubStanding extends SeasonRecord {
  readonly team: LeagueTeamSummary;
  readonly percentage: number | null;
  readonly gamesBack: number;
  readonly runsFor: number;
  readonly runsAgainst: number;
  readonly playoffSeed?: Pick<PlayoffSeed, 'seed' | 'berth' | 'tiebreak'>;
  readonly playoffRace?: Pick<PlayoffSeed, 'seed' | 'berth'>;
}

export interface DivisionStandings {
  readonly id: string;
  readonly name: string;
  readonly clubs: readonly ClubStanding[];
}

export interface SeasonBatting extends Omit<BattingLine, 'playerId'> {
  readonly pinchHits?: number | null;
  readonly intentionalWalks?: number | null;
  readonly games: number;
  readonly homeRuns: number;
  readonly totalBases: number | null;
  readonly plateAppearances: number | null;
  readonly hitByPitch: number | null;
  readonly sacrificeFlies: number | null;
  readonly sacrificeBunts: number | null;
  readonly groundedIntoDoublePlay: number | null;
  readonly stolenBases: number | null;
  readonly caughtStealing: number | null;
}

export interface SeasonPitching extends PitchingLine {
  readonly starts: number;
  readonly appearances?: number;
  readonly earnedRuns: number | null;
  readonly hitBatters: number | null;
  readonly wildPitches?: number | null;
  readonly balks?: number | null;
  readonly pickoffs?: number | null;
}

export interface PlayerSeasonStats {
  readonly id: string;
  readonly name: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly nickname?: string;
  readonly position?: Position | 'P';
  readonly traits?: PlayerTraits;
  readonly team: LeagueTeamSummary;
  readonly opsPlus?: number | null;
  readonly opsPlusProvisional?: boolean;
  readonly batting: SeasonBatting | null;
  readonly pitching: SeasonPitching | null;
}

export interface LeagueLeadersResponse {
  readonly ready: boolean;
  readonly players: readonly PlayerSeasonStats[];
}

export type SeasonFielding = Omit<
  FieldingLine,
  'playerId' | 'passedBalls' | 'opportunities' | 'stolenBasesAllowed' | 'catcherCaughtStealing'
> & {
  readonly passedBalls?: number | null;
  readonly fieldingOpportunities?: number | null;
  readonly outsAboveAverage?: number | null;
  readonly coveredFieldingChances?: number | null;
  readonly coveredFieldingErrors?: number | null;
  readonly stolenBasesAllowed?: number | null;
  readonly catcherCaughtStealing?: number | null;
};
export type FieldingAvailability = 'recorded' | 'partial' | 'unavailable';

export interface CareerBatting extends SeasonBatting {
  readonly leftOnBase?: number | null;
  readonly rispHits?: number | null;
  readonly rispAtBats?: number | null;
  readonly doubles: number | null;
  readonly triples: number | null;
}

export interface CareerPitching extends SeasonPitching {
  readonly gamesFinished?: number | null;
  readonly completeGames?: number | null;
  readonly shutouts?: number | null;
  readonly noHitters?: number | null;
  readonly perfectGames?: number | null;
  readonly appearances: number;
  readonly homeRunsAllowed: number | null;
  readonly battersFaced: number | null;
  readonly strikes: number | null;
  readonly groundOuts: number | null;
  readonly airOuts: number | null;
  readonly wildPitches?: number | null;
  readonly balks?: number | null;
  readonly pickoffs?: number | null;
}

export interface CareerTotals {
  readonly pitchingRecord?: PitcherRecord;
  readonly pitchingRecordPartial?: boolean;
  readonly batting: CareerBatting | null;
  readonly pitching: CareerPitching | null;
  readonly fielding: readonly SeasonFielding[];
  readonly fieldingAvailability: FieldingAvailability;
}

export interface CareerSeasonStats extends CareerTotals {
  readonly publicValue?: import('../public-value.ts').PublicValue;
  readonly seasonId: string;
  readonly season: SeasonLabel;
  readonly team: LeagueTeamSummary;
  readonly phase: GamePhase;
  readonly farmTier?: LeagueClass;
}

export interface FarmCareerStats {
  readonly seasons: readonly CareerSeasonStats[];
  readonly totals: CareerTotals;
}

interface PlayerGameLogBase {
  readonly gameId: string;
  readonly day: number;
  readonly slot: number;
  readonly scheduledAt?: number;
  readonly homeTimeZone?: string;
  readonly team: Pick<LeagueTeamSummary, 'id' | 'name' | 'abbreviation'>;
}

export interface PlayerHittingGameLog extends PlayerGameLogBase {
  readonly line: CareerBatting;
  readonly seasonToDate: CareerBatting;
}

export interface PlayerPitchingGameLog extends PlayerGameLogBase {
  readonly line: CareerPitching;
  readonly seasonToDate: CareerPitching;
  readonly pitchingRecord?: PitcherRecord;
  readonly pitchingRecordPartial?: boolean;
}

export interface PlayerGameLog {
  readonly mode: SchedulingMode;
  readonly hitting: readonly PlayerHittingGameLog[];
  readonly pitching: readonly PlayerPitchingGameLog[];
}

export interface PlayerCareerStats extends Omit<PlayerSeasonStats, 'batting' | 'pitching'> {
  readonly onInjuredList?: boolean;
  readonly leagueName?: string;
  readonly quirks?: readonly PlayerQuirk[];
  readonly scouting?: ScoutingReport;
  readonly scoutingGrade?: 'A' | 'B' | 'C' | 'D' | 'F';
  readonly portrait?: PlayerArtwork;
  readonly biography: PlayerBiography;
  readonly seasons: readonly CareerSeasonStats[];
  readonly totals: Readonly<Record<GamePhase, CareerTotals>>;
  readonly farm?: FarmCareerStats;
  readonly publicValue?: import('../public-value.ts').PublicValue;
  readonly publicSeasons?: readonly {
    seasonId: string;
    season: SeasonLabel;
    leagueId: string;
    leagueName?: string;
    value: import('../public-value.ts').PublicValue;
  }[];
}

export interface PlayerBiography {
  readonly birthplace?: import('../birthplace.ts').Birthplace;
  readonly twoWayPosition?: Position | 'P';
  readonly nickname?: string;
  readonly hometown?: string;
  readonly age?: number;
  readonly height?: number;
  readonly weight?: number;
  readonly interests?: readonly string[];
  readonly hometownId?: string;
  readonly bats?: ThrowingHand | 'switch';
  readonly throws?: ThrowingHand;
  readonly secondaryPositions?: readonly Position[];
}

export interface TeamSeasonForm extends SeasonRecord {
  readonly teamId: string;
  readonly lastTen: SeasonRecord;
  readonly streak: { readonly winning: boolean; readonly games: number };
  readonly runDifferential: number;
  readonly earnedRuns?: number;
}
