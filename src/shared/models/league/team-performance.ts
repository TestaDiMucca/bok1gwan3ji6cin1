import type { SeasonBatting, SeasonPitching, TeamSeasonForm } from './league-stats.ts';
import type { Player } from '../exhibition.ts';
import type { TeamSeasonStanding } from './league.ts';

export interface TeamSeasonTotals {
  readonly teamId: string;
  readonly batting?: SeasonBatting;
  readonly pitching?: SeasonPitching;
}

export interface TeamSeasonTotalsResponse {
  readonly ready: boolean;
  readonly teams: readonly TeamSeasonTotals[];
}

export interface TeamPerformanceStats {
  readonly homeRuns: number;
  readonly average: number | null;
  readonly ops: number | null;
  readonly era: number | null;
  readonly whip: number | null;
}

export interface TeamPerformanceSeason extends TeamPerformanceStats {
  readonly number: number;
  readonly name: string;
  readonly form: TeamSeasonForm | null;
  readonly ranks: Readonly<
    Partial<Record<TeamPerformanceMetric, { place: number; tied: boolean }>>
  >;
}

export type TeamPerformanceMetric =
  | 'record'
  | 'percentage'
  | 'lastTen'
  | 'streak'
  | 'runDifferential'
  | 'homeRuns'
  | 'average'
  | 'ops'
  | 'era'
  | 'whip';

export type TeamLeaderMetric = 'homeRuns' | 'hits' | 'ops' | 'era' | 'whip' | 'wins';

export interface PerformancePlayer extends Pick<
  Player,
  'portrait' | 'height' | 'weight' | 'firstName' | 'lastName' | 'nickname'
> {
  readonly id: string;
  readonly name: string;
  readonly batting?: SeasonBatting;
  readonly pitching?: SeasonPitching;
}

export interface TeamPerformance {
  readonly statsReady: boolean;
  readonly hittingReady: boolean;
  readonly extraStreaksReady: boolean;
  readonly seasons: readonly TeamPerformanceSeason[];
  readonly current: TeamSeasonStanding | null;
  readonly leaders: readonly {
    readonly metric: TeamLeaderMetric;
    readonly value: number;
    readonly players: readonly PerformancePlayer[];
  }[];
  readonly hittingStreaks: readonly (PerformancePlayer & { readonly games: number })[];
  readonly reachingStreaks: readonly (PerformancePlayer & { readonly games: number })[];
  readonly scorelessStreaks: readonly (PerformancePlayer & { readonly outs: number })[];
  readonly qualityStartStreaks: readonly (PerformancePlayer & { readonly starts: number })[];
  readonly farm:
    | (TeamPerformanceStats & {
        readonly name: string;
        readonly seasonName: string | null;
        readonly wins: number;
        readonly losses: number;
      })
    | null;
}
