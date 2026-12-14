import type { PublicOffseasonProgress, PublicOffseasonTransaction } from './offseason.ts';
import type { LeagueClass } from '#models/league/classification';

/** Keep 90% of generated incumbents on fixed deals and leave about one slot in ten open. */
export const defaultFixedRosterPercentage = 90;

export type OffseasonSimulatorScenario =
  'neutral' | 'quirk-contrast' | 'scarce-coverage' | 'low-budget' | 'farm-medical' | 'multi-league';

export interface OffseasonSimulatorConfig {
  readonly seed: number;
  readonly poolSize: number;
  readonly scenario: OffseasonSimulatorScenario;
  /** Share of each generated parent roster kept on fixed contracts, from 0 to 100. */
  readonly fixedRosterPercentage?: number;
  readonly expiringContracts?: number;
  readonly minimumOfferFactor?: number;
  readonly annualBudget?: number;
  readonly trace?: boolean;
}

export interface OffseasonSimulatorClub {
  readonly id: string;
  readonly name: string;
  readonly classification: LeagueClass;
  readonly initialRosterSize: number;
  readonly fixedRosterCount: number;
  readonly batters: number;
  readonly pitchers: number;
  readonly batterNeed: number;
  readonly pitcherNeed: number;
  readonly annualBudget: number;
  readonly commitments: number;
  readonly quirks: readonly string[];
}

export interface OffseasonSimulatorDecision {
  readonly id: number;
  readonly tickId: number;
  readonly teamId: string;
  readonly playerId: string;
  readonly playerName: string;
  readonly stage: string;
  readonly phase: string;
  readonly round: number;
  readonly outcome: string;
  readonly reason?: string;
  readonly details: unknown;
}

export interface OffseasonSimulatorTimelineEvent {
  readonly id: string;
  readonly occurredAt: number;
  readonly kind: string;
  readonly player?: { readonly id: string; readonly name: string };
  readonly team: { readonly id: string; readonly name: string };
  readonly detail?: string;
}

export interface OffseasonSimulatorRun {
  readonly id: string;
  readonly seed: number;
  readonly poolSize: number;
  readonly fixedRosterPercentage: number;
  readonly scenario: OffseasonSimulatorScenario;
  readonly mode: 'run' | 'rerun' | 'replay';
  readonly status: 'ready' | 'running' | 'paused' | 'blocked' | 'complete';
  readonly phase: string;
  readonly round: number;
  readonly blockedReason: string | null;
  readonly traceEnabled: boolean;
  readonly traceRows: number;
  readonly traceTruncated: boolean;
  readonly unsignedPool: number;
  readonly clubs: readonly OffseasonSimulatorClub[];
  readonly decisions: readonly OffseasonSimulatorDecision[];
  readonly timeline: readonly OffseasonSimulatorTimelineEvent[];
  readonly spectatorPreview: {
    readonly progress: PublicOffseasonProgress | null;
    readonly transactions: readonly PublicOffseasonTransaction[];
  };
}
