/** Public terms for an agreed contract. Internal budgets and offers are not included. */
export interface ContractSummary {
  readonly playerId: string;
  readonly teamId: string;
  readonly salary: number;
  readonly seasons: number;
  readonly totalGuarantee: number;
}

/** A committed transaction that is suitable for a public activity feed. */
export interface OffseasonTransactionSummary {
  readonly id: string;
  readonly leagueId: string;
  readonly playerId: string;
  readonly teamId: string;
  readonly kind: 'signing' | 'renewal' | 'release';
  readonly occurredAt: number;
  readonly contract?: ContractSummary;
}

export type OffseasonPhase = 'renewing' | 'market' | 'repair' | 'ready' | 'published';

export interface OffseasonSummary {
  readonly seasonId: string;
  readonly leagueId: string;
  readonly phase: OffseasonPhase;
  readonly round: number;
  readonly rounds: number;
  readonly paused: boolean;
  readonly worldPaused: boolean;
  readonly revision: number;
  readonly nextDue: number | null;
  readonly blockedReason: string | null;
  readonly advancing: boolean;
}
