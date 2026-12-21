import type { ContractSummary } from '#models/offseason';

export interface Contract extends ContractSummary {
  readonly id: string;
  readonly startClubSeasonOrdinal: number;
  readonly status: 'active' | 'released' | 'expired' | 'renewed';
  readonly policyVersion: string;
}

export interface SalaryObligation {
  readonly contractId: string;
  readonly teamId: string;
  readonly clubSeasonOrdinal: number;
  readonly salary: number;
}

export interface PrivateOffer {
  readonly id: string;
  readonly playerId: string;
  readonly teamId: string;
  readonly salary: number;
  readonly startClubSeasonOrdinal: number;
  readonly seasons: number;
  readonly status: 'live' | 'accepted' | 'rejected' | 'withdrawn';
}

export interface PrivateValuation {
  readonly playerId: string;
  readonly teamId: string;
  readonly policyVersion: string;
  readonly evidence: unknown;
}

export interface PrivatePreferences {
  readonly salary: number;
  readonly term: number;
  readonly affinity: number;
  readonly opportunity: number;
}
