import type { LeagueClass } from '#models/league/classification';
import type { OffseasonSummary } from '#models/offseason';
import type { ManagerIdentity } from '#models/league/manager';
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
  readonly canEditWorld?: boolean;
  readonly account: AccountSummary;
  readonly csrf: string;
}

export type { WorldCity } from './world-enrichment.ts';

export type PoolKind = 'city' | 'league' | 'first' | 'last';
export interface NamePool {
  readonly kind: PoolKind;
  readonly locale: string;
  readonly weight: number;
  readonly names: readonly string[];
}

export interface WorldSettings {
  readonly regions?: readonly import('./world-enrichment.ts').WorldRegion[];
  readonly map?: import('./world-map.ts').WorldMapData | null;
  readonly abroadShare?: number;
  readonly agingEnabled?: boolean;
  readonly civicMin?: number;
  readonly civicMax?: number;
  readonly originBackfill?: {
    mapped: number;
    abroad: number;
    unknownLocale: number;
    unresolved?: number;
  };
  readonly name: string;
  readonly timeZone: string;
  readonly pools: readonly NamePool[];
  readonly revision: number;
}

export interface DraftDivision {
  readonly id: string;
  readonly name: string;
  readonly teams: readonly {
    readonly id: string;
    readonly cityId: string;
    readonly managerId?: string;
  }[];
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
  readonly ecosystem?: import('./league/ecosystem.ts').LeagueEcosystem;
  readonly closure?: ManagedClosure;
  readonly offseason?: OffseasonSummary | null;
  readonly classification?: LeagueClass;
  readonly classLocked?: boolean;
  readonly motto?: string;
  readonly color: string;
  readonly playback?: {
    readonly paused: boolean;
    readonly seasonId: string;
    readonly mode: SchedulingMode;
  };
  readonly logoId: string | null;
  readonly portraitCaps: boolean;
  readonly id: string;
  readonly name: string;
  readonly accent: LeagueAccent;
  readonly revision: number;
  readonly season: number | null;
  readonly seasonMode?: SchedulingMode;
  readonly canPublish: boolean;
  readonly archived: boolean;
}

export interface CompatibleLeagueDraft {
  readonly template: 'continental' | 'coastal' | 'isles';
  readonly clubCount?: number;
  readonly revision: number;
  readonly mode: SchedulingMode;
  readonly openingDate: string;
  readonly preset: 'full';
}

export interface ManagedTeam extends Required<ClubUniform> {
  readonly closure?: ManagedClosure;
  readonly closed?: boolean;
  readonly defaultLetterLogos?: boolean;
  readonly setupOpen?: boolean;
  readonly classification?: LeagueClass;
  readonly motto?: string;
  readonly managerOptions?: readonly Pick<ManagerIdentity, 'id' | 'name'>[];
  readonly logoId: string | null;
  readonly portraitCaps: boolean;
  readonly id: string;
  readonly leagueId: string;
  readonly name: string;
  readonly abbreviation: string;
  readonly park: string;
  readonly parkId: string | null;
  readonly parkRevision?: number | null;
  readonly cityId: string;
  readonly primaryColor: string;
  readonly secondaryColor: string;
  readonly revision: number;
}

export interface ManagedClosure {
  readonly id: string;
  readonly revision: number;
  readonly season: number;
  readonly state: 'pending' | 'committed';
}

export interface ManagedPlayer {
  readonly eligibleEcosystems?: readonly import('./league/ecosystem.ts').LeagueEcosystem[];
  readonly disciplineHistory?: readonly import('./discipline-history.ts').DisciplineHistory[];
  readonly disciplineTactics?: readonly import('./discipline.ts').Tactic[];
  readonly retirementPending?: boolean;
  readonly id: string;
  readonly role: 'batter' | 'pitcher';
  readonly slot: number;
  readonly revision: number;
  readonly retired: boolean;
  readonly profile: Record<string, unknown>;
}

export interface PlayerDirectoryEntry {
  readonly quirks?: readonly import('./differentiation.ts').PlayerQuirk[];
  readonly id: string;
  readonly name: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly nickname?: string;
  readonly position: string;
  readonly retired: boolean;
  readonly club: Pick<ManagedTeam, 'id' | 'name' | 'leagueId'> | null;
}

export type PlayerDraft = Pick<ManagedPlayer, 'id' | 'role' | 'profile'>;

export interface PlayerDraftPreview {
  readonly players: readonly PlayerDraft[];
}

export interface PlayerDraftResult {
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
