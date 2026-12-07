import type { BattingLine, PitchingLine } from './game-result.ts';
import type { LeagueTeamSummary } from './league.ts';
import type { PlayoffSeed } from './playoffs.ts';
import type { Position } from './exhibition.ts';
import type { PlayerTraits } from './player-profile.ts';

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
}

export interface DivisionStandings {
  readonly id: string;
  readonly name: string;
  readonly clubs: readonly ClubStanding[];
}

export interface SeasonBatting extends Omit<BattingLine, 'playerId'> {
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
  readonly earnedRuns: number | null;
  readonly hitBatters: number | null;
}

export interface PlayerSeasonStats {
  readonly id: string;
  readonly name: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly position?: Position;
  readonly traits?: PlayerTraits;
  readonly team: LeagueTeamSummary;
  readonly batting: SeasonBatting | null;
  readonly pitching: SeasonPitching | null;
}
