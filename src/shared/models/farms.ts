import type { LeagueClass } from './league/classification.ts';

export type FarmLinkKind = 'automatic' | 'explicit';
export type FarmProvisioningStatus = 'pending' | 'ready' | 'blocked';
export type FarmAssignmentReason = 'callup' | 'demotion' | 'repair' | 'override';

export interface FarmClub {
  readonly id: string;
  readonly worldKey: string;
  readonly classification: LeagueClass;
  readonly archived: boolean;
  readonly competitionKind: 'ordinary' | 'farm';
}

export interface FarmLink {
  readonly parentTeamId: string;
  readonly farmTeamId: string;
  readonly kind: FarmLinkKind;
  readonly active: boolean;
}

export interface FarmMoveInput {
  readonly operationKey: string;
  readonly playerId: string;
  readonly fromTeamId: string;
  readonly toTeamId: string;
  readonly slot: number;
  readonly expectedPlayerRevision: number;
  readonly expectedFromTeamRevision: number;
  readonly expectedToTeamRevision: number;
  readonly reason: FarmAssignmentReason;
}

export interface FarmRosterPolicy {
  readonly targets: Readonly<{ batter: number; pitcher: number }>;
  readonly minimumSalary: number;
  readonly fixedAllowance: number;
  readonly bootstrapSeed: number;
}

export interface FarmProvisioningState {
  readonly parentTeamId: string;
  readonly farmTeamId: string;
  readonly status: FarmProvisioningStatus;
  readonly completedPlayers: number;
  readonly requiredPlayers: number;
  readonly blockedReason: string | null;
}

export interface FarmSettings {
  readonly enabled: boolean;
  readonly dailyTime: string;
  readonly timeZone: string;
  readonly effectiveFrom: number;
  readonly lastDate?: string;
  readonly lastOutcome?: 'played' | 'off-day' | 'blocked';
  readonly revision: number;
}

export interface FarmPeriodSummary {
  readonly classification: 'earth' | 'moon';
  readonly year: number;
  readonly games: number;
  readonly batting: Readonly<Record<string, number>>;
  readonly pitching: Readonly<Record<string, number>>;
  readonly battingMissing: Readonly<Record<string, number>>;
  readonly pitchingMissing: Readonly<Record<string, number>>;
}
