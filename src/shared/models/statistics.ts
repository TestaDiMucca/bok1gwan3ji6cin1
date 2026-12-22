import type { PlayerCardData } from './player-directory.ts';
import type { LeagueSortInfo } from './league/league.ts';

export const statsPositions = [
  'P',
  'C',
  '1B',
  '2B',
  '3B',
  'SS',
  'LF',
  'CF',
  'RF',
  'OF',
  'DH',
  'PH',
  'PR',
] as const;
export const hittingStats = [
  'g',
  'pa',
  'ab',
  'r',
  'h',
  'doubles',
  'triples',
  'hr',
  'rbi',
  'bb',
  'so',
  'sb',
  'cs',
  'avg',
  'obp',
  'slg',
  'ops',
  'lob',
  'rispAvg',
  'gidp',
  'ph',
  'sh',
  'sf',
  'tb',
] as const;
export const pitchingStats = [
  'g',
  'gs',
  'w',
  'l',
  'sv',
  'hld',
  'outs',
  'h',
  'r',
  'er',
  'hr',
  'bb',
  'so',
  'hbp',
  'wp',
  'bk',
  'era',
  'whip',
  'gf',
  'pPerPa',
  'strikePct',
  'kPer9',
  'bbPer9',
  'cg',
  'sho',
  'nh',
  'pg',
] as const;
export const fieldingStats = [
  'g',
  'defOuts',
  'po',
  'assists',
  'errors',
  'dp',
  'fpct',
  'oaa',
  'rf',
  'rf9',
  'pb',
  'catcherSb',
  'catcherCs',
  'catcherCsPct',
] as const;
export type StatsMetric =
  | 'opsPlus'
  | 'eraPlus'
  | 'war'
  | (typeof hittingStats)[number]
  | (typeof pitchingStats)[number]
  | (typeof fieldingStats)[number];
export interface StatsQuery {
  readonly ecosystem?: import('./league/ecosystem.ts').LeagueEcosystem;
  readonly view: 'players' | 'teams';
  readonly discipline: 'hitting' | 'pitching' | 'fielding';
  readonly timeframe: 'season' | 'career';
  readonly season: 'latest' | number;
  readonly phase: 'regular' | 'postseason';
  readonly league?: string;
  readonly team?: string;
  readonly positions: readonly string[];
  readonly qualified: boolean;
  readonly hideNoStats: boolean;
  readonly sort: StatsMetric;
  readonly direction: 'asc' | 'desc';
  readonly page: number;
  readonly limit: 25 | 50 | 100;
}
export interface StatsAffiliation {
  readonly teamId: string;
  readonly teamName: string;
  readonly abbreviation: string;
  readonly leagueId: string;
  readonly leagueName: string;
  readonly leagueLogoId?: string | null;
  readonly leagueColor?: string | null;
  readonly leagueAccent?: import('./league/league.ts').LeagueAccent;
  readonly seasonId: string;
  readonly seasonNumber: number;
  readonly seasonName: string;
}
interface StatsRowBase {
  readonly id: string;
  readonly name: string;
  readonly rank: number | null;
  readonly publicProvisional?: boolean;
  readonly eraPlusProvisional?: boolean;
  readonly values: Readonly<Record<string, number | null>>;
  readonly affiliations: readonly StatsAffiliation[];
}
export type StatsRow =
  | (StatsRowBase & { readonly kind: 'player'; readonly player: PlayerCardData })
  | (StatsRowBase & { readonly kind: 'team' });
export interface StatsMetadata {
  readonly leagues: readonly ({ readonly id: string; readonly name: string } & LeagueSortInfo)[];
  readonly teams: readonly { id: string; name: string; leagueId: string; seasonNumber: number }[];
  readonly seasons: readonly {
    readonly ecosystem?: import('./league/ecosystem.ts').LeagueEcosystem;
    id: string;
    leagueId: string;
    number: number;
    name: string;
    latest: boolean;
  }[];
}
interface StatsResponseBase {
  readonly status: 'preparing' | 'ready';
  readonly query: StatsQuery;
  readonly metadata: StatsMetadata;
  readonly resolvedSeasons: readonly string[];
  readonly revision: number;
  readonly total: number;
}

export type StatsResponse = StatsResponseBase &
  (
    | { readonly view: 'players'; readonly rows: readonly Extract<StatsRow, { kind: 'player' }>[] }
    | { readonly view: 'teams'; readonly rows: readonly Extract<StatsRow, { kind: 'team' }>[] }
  );
