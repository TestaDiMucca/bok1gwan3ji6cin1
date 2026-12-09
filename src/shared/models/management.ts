import type {
  LeagueAccent,
  LeagueRules,
  SchedulingMode,
  SeasonPreset,
} from '#models/league/league';
import type { ClubUniform } from './artwork.ts';

export type AccountRole = 'editor' | 'admin';
export interface AccountSummary {
  readonly id: string;
  readonly username: string;
  readonly role: AccountRole;
  readonly disabled: boolean;
  readonly mustChange: boolean;
  readonly revision: number;
}

export interface EditorSession {
  readonly account: AccountSummary;
  readonly csrf: string;
}

export interface WorldCity {
  readonly id: string;
  readonly name: string;
  readonly timeZone: string;
  readonly x: number;
  readonly y: number;
  readonly revision: number;
}

export type PoolKind = 'city' | 'league' | 'first' | 'last';
export interface NamePool {
  readonly kind: PoolKind;
  readonly locale: string;
  readonly weight: number;
  readonly names: readonly string[];
}

export interface WorldSettings {
  readonly name: string;
  readonly timeZone: string;
  readonly pools: readonly NamePool[];
  readonly revision: number;
}

export interface DraftDivision {
  readonly id: string;
  readonly name: string;
  readonly teams: readonly { readonly id: string; readonly cityId: string }[];
}

export interface SeasonDraft {
  readonly divisions: readonly DraftDivision[];
  readonly seed: number;
  readonly preset: SeasonPreset;
  readonly mode: SchedulingMode;
  readonly openingDate: string;
  readonly rules: LeagueRules;
  readonly partner: string;
}

export interface ManagedLeague {
  readonly playback?: { readonly paused: boolean; readonly seasonId: string };
  readonly logoId: string | null;
  readonly portraitCaps: boolean;
  readonly id: string;
  readonly name: string;
  readonly accent: LeagueAccent;
  readonly revision: number;
  readonly season: number | null;
  readonly canPublish: boolean;
  readonly archived: boolean;
}

export interface ManagedTeam extends Required<ClubUniform> {
  readonly logoId: string | null;
  readonly portraitCaps: boolean;
  readonly id: string;
  readonly leagueId: string;
  readonly name: string;
  readonly abbreviation: string;
  readonly park: string;
  readonly cityId: string;
  readonly primaryColor: string;
  readonly secondaryColor: string;
  readonly revision: number;
}

export interface ManagedPlayer {
  readonly id: string;
  readonly role: 'batter' | 'pitcher';
  readonly slot: number;
  readonly revision: number;
  readonly retired: boolean;
  readonly profile: Record<string, unknown>;
  readonly reserveLeague?: PlayerReserveLeague;
}

export interface PlayerDirectoryEntry {
  readonly id: string;
  readonly name: string;
  readonly position: string;
  readonly retired: boolean;
  readonly club: Pick<ManagedTeam, 'id' | 'name' | 'leagueId'> | null;
  readonly reserveLeague?: PlayerReserveLeague;
}

export type PlayerReserveLeague = Pick<ManagedLeague, 'id' | 'name'>;
export type PlayerDraft = Pick<ManagedPlayer, 'id' | 'role' | 'profile'>;

export interface PlayerDraftPreview {
  readonly leagues: readonly PlayerReserveLeague[];
  readonly players: readonly PlayerDraft[];
}

export interface PlayerDraftResult {
  readonly league: PlayerReserveLeague;
  readonly count: number;
}

export const bulkPlayerDraftLimit = 50;

export const directoryPositions = [
  'P',
  'C',
  '1B',
  '2B',
  '3B',
  'SS',
  'LF',
  'CF',
  'RF',
  'DH',
] as const;
