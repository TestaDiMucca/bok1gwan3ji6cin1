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

export interface MarketReport {
  readonly seasonId: string;
  readonly season: number;
  readonly generated: number;
  readonly signings: number;
  readonly renewals: number;
  readonly releases: number;
  readonly retired: number;
  readonly closures: number;
  readonly farmCleanups: number;
}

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

export interface PublicOffseasonProgress {
  readonly blocked: boolean;
  readonly advancing: boolean;
  readonly nextDue: number | null;
  readonly phase: OffseasonPhase;
  readonly round: number;
  readonly rounds: number;
  readonly paused: boolean;
}

export interface PublicContractTerms {
  readonly salary: number;
  readonly seasons: number;
  readonly totalGuarantee: number;
  readonly status: 'active' | 'released' | 'expired' | 'renewed';
  readonly employer: { readonly id: string; readonly name: string };
  readonly assignment?: {
    readonly id: string;
    readonly name: string;
    readonly status?: 'farm' | 'reserve';
  };
}

export interface PublicOffseasonTransaction {
  readonly id: string;
  readonly player: { readonly id: string; readonly name: string };
  readonly team: { readonly id: string; readonly name: string };
  readonly kind:
    | 'signing'
    | 'renewal'
    | 'release'
    | 'trade'
    | 'designation'
    | 'claim'
    | 'return'
    | 'assignment'
    | 'initial';
  readonly occurredAt: number;
  readonly contract?: PublicContractTerms;
  readonly trade?: readonly {
    readonly player: { readonly id: string; readonly name: string };
    readonly from: { readonly id: string; readonly name: string };
    readonly to: { readonly id: string; readonly name: string };
  }[];
}

export interface PublicTransactionPage {
  readonly entries: readonly PublicOffseasonTransaction[];
  readonly nextCursor: string | null;
}

export interface PublicPlayerContracts {
  readonly current?: PublicContractTerms;
  readonly history: readonly PublicOffseasonTransaction[];
}

export interface ClubBudgetManagement {
  readonly revision: number;
  readonly annualBudget: number;
  readonly fundingMode: 'automatic' | 'manual';
  readonly seasonOrdinal: number;
  readonly committedSalary: number;
  readonly releasedGuarantees: number;
  readonly reservedOffers: number;
  readonly repairOverruns: number;
}

export interface CommissionerContractPlayer {
  readonly id: string;
  readonly name: string;
  readonly role: 'batter' | 'pitcher';
  readonly playerRevision: number;
  readonly slot?: number;
}

export interface CommissionerContractOptions {
  readonly teamRevision: number;
  readonly unsigned: readonly CommissionerContractPlayer[];
  readonly releasable: readonly CommissionerContractPlayer[];
  readonly availableSlots: {
    readonly batter: readonly number[];
    readonly pitcher: readonly number[];
  };
}
