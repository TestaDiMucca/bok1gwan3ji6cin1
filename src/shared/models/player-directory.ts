import type { PlayerAppearance, ClubUniform } from './artwork.ts';
import type { PlayerCareerStats, PlayerBiography } from './league/league-stats.ts';
import type { Player } from './exhibition.ts';
import type { FarmPeriodSummary } from './farms.ts';

export interface PlayerClub extends ClubUniform {
  readonly id: string;
  readonly name: string;
  readonly leagueId?: string;
  readonly primaryColor?: string;
  readonly secondaryColor?: string;
  readonly portraitCaps?: boolean;
  readonly assignmentLabel?: string;
  readonly league?: {
    readonly id: string;
    readonly name: string;
    readonly logoId?: string | null;
    readonly color?: string;
  };
}
export interface PlayerCardData extends PlayerAppearance {
  readonly id: string;
  readonly name: string;
  readonly positions: readonly string[];
  readonly team?: PlayerClub;
  readonly retired?: boolean;
  readonly onInjuredList?: boolean;
}
export interface WorldPlayer extends PlayerCardData {
  readonly biography: PlayerBiography;
  readonly traits?: Player['traits'];
  readonly quirks?: Player['quirks'];
  readonly career?: PlayerCareerStats;
  readonly farmPeriods?: readonly FarmPeriodSummary[];
  readonly debut?: {
    readonly team: { readonly id: string; readonly name: string; readonly leagueId: string };
    readonly season: {
      readonly number: number;
      readonly name: string;
      readonly abbreviation: string;
    };
  };
}
export interface PlayerDirectory {
  readonly letter: string;
  readonly entries: readonly PlayerCardData[];
  readonly hasNext: boolean;
}
