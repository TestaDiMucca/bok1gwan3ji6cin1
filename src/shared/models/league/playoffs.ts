import type { LeagueGameScore, LeagueTeamSummary } from './league.ts';

export interface PlayoffSeed {
  readonly team: LeagueTeamSummary;
  readonly seed: number;
  readonly berth: 'division' | 'wildCard' | 'exhibition';
  readonly tiebreak?: 'headToHead' | 'division' | 'recent' | 'draw';
}

export type PlayoffSeriesId = 'semifinal-1' | 'semifinal-2' | 'final';
export type PlayoffRound = 'semifinal' | 'final';

export interface PlayoffFormat {
  readonly teams?: 2 | 4;
  readonly semifinalGames: number;
  readonly finalGames: number;
}

export interface PlayoffMatchup {
  readonly seriesId: PlayoffSeriesId;
  readonly gameNumber: number;
  readonly away: LeagueTeamSummary;
  readonly home: LeagueTeamSummary;
}

export interface PlayoffGame extends PlayoffMatchup {
  readonly id: string;
  readonly slate: number;
  readonly status?: LeagueGameScore;
}

export interface PlayoffSeries {
  readonly id: PlayoffSeriesId;
  readonly round: PlayoffRound;
  readonly bestOf: number;
  readonly higher?: PlayoffSeed;
  readonly lower?: PlayoffSeed;
  readonly wins: { readonly higher: number; readonly lower: number };
  readonly winner?: PlayoffSeed;
  readonly games: readonly PlayoffGame[];
}

export interface PlayoffBracket {
  readonly seeds: readonly PlayoffSeed[];
  readonly series: readonly PlayoffSeries[];
  readonly champion?: LeagueTeamSummary;
}
