import type { LeagueTeamSummary } from './league.ts';

export interface DirectoryTeam extends LeagueTeamSummary {
  readonly divisionPlace?: number;
  readonly tied?: boolean;
  readonly pending?: boolean;
}

export interface DirectoryLeague {
  readonly id: string;
  readonly name: string;
  readonly color?: string;
  readonly logoId?: string | null;
  readonly divisions: readonly {
    readonly id: string;
    readonly name: string;
    readonly teams: readonly DirectoryTeam[];
  }[];
}
