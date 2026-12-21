import type { LeagueTeamSummary } from './league.ts';
import type { LeagueClass } from './classification.ts';

export interface DirectoryTeam extends LeagueTeamSummary {
  readonly divisionPlace?: number;
  readonly tied?: boolean;
  readonly pending?: boolean;
}

export interface DirectoryLeague {
  readonly ecosystem?: import('./ecosystem.ts').LeagueEcosystem;
  readonly id: string;
  readonly name: string;
  readonly classification?: LeagueClass;
  readonly color?: string;
  readonly logoId?: string | null;
  readonly divisions: readonly {
    readonly id: string;
    readonly name: string;
    readonly teams: readonly DirectoryTeam[];
  }[];
}

export interface TeamFilterLeague {
  readonly id: string;
  readonly name: string;
  readonly classification?: LeagueClass;
  readonly teams: readonly { readonly id: string; readonly name: string }[];
}
