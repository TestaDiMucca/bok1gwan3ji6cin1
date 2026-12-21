import type { ClubUniform } from '#models/artwork';
import type { ClubStyle, LeagueAccent } from './league.ts';
import type { LeagueClass } from './classification.ts';
import type { PlayerDraft, SeasonDraft, ManagedTeam, WorldCity } from '#models/management';
import type { ParkProposal, WorldPark } from '#models/park';

export type CreationPlayer = {
  readonly key: string;
  readonly role: PlayerDraft['role'];
  readonly slot: number;
} & (
  | { readonly kind: 'generated'; readonly profile: Record<string, unknown> }
  | {
      readonly kind: 'existing';
      readonly playerId: string;
      readonly revision: number;
      readonly name: string;
    }
);
export interface CreationTeam extends Pick<
  ManagedTeam,
  'name' | 'abbreviation' | 'park' | 'parkId' | 'cityId' | 'primaryColor' | 'secondaryColor'
> {
  readonly id: string;
  readonly divisionId: string;
  readonly motto: string;
  readonly style: ClubStyle;
  readonly cityRevision?: number;
  readonly parkRevision?: number;
  readonly parkProposal?: ParkProposal;
  readonly logoId: string | null;
  readonly capStyle: '1' | '2';
  readonly jerseyStyle: NonNullable<ClubUniform['jerseyStyle']>;
  readonly managerId?: string;
  readonly managerRevision?: number;
  readonly generation: number;
  readonly players: readonly CreationPlayer[];
}
export interface LeagueCreation {
  readonly ecosystem?: import('./ecosystem.ts').LeagueEcosystem;
  readonly version: 1;
  readonly seed: number;
  readonly locale: string;
  readonly worldRevision: number;
  readonly name: string;
  readonly motto: string;
  readonly classification: LeagueClass;
  readonly accent: LeagueAccent;
  readonly color: string;
  readonly logoId: string | null;
  readonly portraitCaps: boolean;
  readonly defaultLetterLogos?: boolean;
  readonly divisions: readonly { readonly id: string; readonly name: string }[];
  readonly teams: readonly CreationTeam[];
  readonly season: Omit<SeasonDraft, 'divisions'>;
  readonly partnerRevision?: number;
}
export interface CreationRecord {
  readonly id: string;
  readonly revision: number;
  readonly configuration: LeagueCreation;
  readonly completedLeagueId?: string;
}
export interface CreationListEntry {
  readonly id: string;
  readonly revision: number;
  readonly name: string;
  readonly teamCount: number;
  readonly classification: LeagueClass;
}
export interface CreationOptions {
  readonly partners: readonly (import('#models/management').CompatibleLeagueDraft & {
    readonly id: string;
    readonly name: string;
  })[];
  readonly cities: readonly WorldCity[];
  readonly parks: readonly WorldPark[];
  readonly worldRevision: number;
  readonly managers: readonly {
    readonly id: string;
    readonly name: string;
    readonly revision: number;
  }[];
}
