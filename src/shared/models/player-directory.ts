import type { PlayerAppearance, ClubUniform } from './artwork.ts';
import type { PlayerCareerStats, PlayerBiography } from './league/league-stats.ts';
import type { Player } from './exhibition.ts';
import { statsPositions } from './statistics.ts';
import type { LeagueClass } from './league/classification.ts';

export const playerDirectoryPositions = statsPositions.filter(
  (position) => position !== 'PH' && position !== 'PR',
);
export type PlayerDirectoryPosition = (typeof playerDirectoryPositions)[number];
export const playerGenders = ['M', 'F'] as const;
export type PlayerGender = (typeof playerGenders)[number];
export interface PlayerDirectoryFilters {
  readonly gender?: PlayerGender;
  readonly position?: PlayerDirectoryPosition;
  readonly tier?: LeagueClass;
  readonly league?: string;
  readonly team?: string;
}
export interface PlayerClub extends ClubUniform {
  readonly ecosystem?: import('./league/ecosystem.ts').LeagueEcosystem;
  readonly id: string;
  readonly name: string;
  readonly leagueId?: string;
  readonly primaryColor?: string;
  readonly secondaryColor?: string;
  readonly portraitCaps?: boolean;
  readonly assignmentStatus?: 'farm' | 'reserve';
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
  readonly firstName?: string;
  readonly lastName?: string;
  readonly nickname?: string;
  readonly positions: readonly string[];
  readonly team?: PlayerClub;
  readonly retired?: boolean;
  readonly onInjuredList?: boolean;
  readonly suspended?: boolean;
}
export interface WorldPlayer extends PlayerCardData {
  readonly disciplineHistory?: readonly import('./discipline-history.ts').DisciplineHistory[];
  readonly careerLink?: { readonly kind: 'civic' | 'manager' | 'coach'; readonly id: string };
  readonly retirementLikelihood?: number;
  readonly favoriteCivicFigures?: readonly { readonly id: string; readonly name: string }[];
  readonly biography: PlayerBiography;
  readonly traits?: Player['traits'];
  readonly quirks?: Player['quirks'];
  readonly career?: PlayerCareerStats;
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
