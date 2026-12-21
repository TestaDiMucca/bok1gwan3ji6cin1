import type { OffseasonPhase } from '#models/offseason';
import type { LeagueClass } from '#models/league/classification';
import type { ClubStyle } from '#models/league/league';
import type { PlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import type {
  RoleNeed,
  MarketValuation,
  PlayerPreferences,
  PlayerOffer,
} from '#server/baseball/offseason/evaluation/models';
import type { ClubPolicy } from '#data/offseason/market-policy';
import type { EffectiveFrontOfficePolicy, FrontOfficePolicyRecord } from '#models/front-office';
import type { PrivateFarmPerformance } from '#server/baseball/farms/evidence/summaries';
import type { CohesionFit } from '#models/cohesion';
import type { CohesionPerson } from '#server/baseball/cohesion/compatibility';

export type OffseasonWrite =
  | { readonly kind: 'open'; readonly seasonId: string; readonly now: number }
  | { readonly kind: 'award-retry'; readonly seasonId: string; readonly now: number }
  | {
      readonly kind: 'step';
      readonly now: number;
      readonly trigger?:
        | { readonly kind: 'offseason' }
        | {
            readonly kind: 'season-repair';
            readonly seasonId: string;
          }
        | {
            readonly kind: 'game-injury';
            readonly teamId: string;
            readonly gameId: string | null;
          };
      readonly diagnostics?: MarketTraceOptions;
    }
  | {
      readonly kind: 'control';
      readonly seasonId: string;
      readonly revision: number;
      readonly action: 'pause' | 'resume' | 'advance' | 'retry';
      readonly now: number;
    }
  | { readonly kind: 'world-pause'; readonly paused: boolean; readonly now: number }
  | { readonly kind: 'block'; readonly seasonIds: readonly string[] }
  | {
      readonly kind: 'policy';
      readonly teamId: string;
      readonly revision: number;
      readonly policy: ClubPolicy;
    }
  | {
      readonly kind: 'front-office';
      readonly teamId: string;
      readonly revision: number;
      readonly quirks: unknown;
    };

export interface MarketTraceOptions {
  readonly runId: string;
  readonly maxRows: number;
  readonly maxBytes: number;
}

export interface MarketDecisionTrace {
  readonly tickId: number;
  readonly teamId: string;
  readonly playerId: string;
  readonly stage: 'evaluation' | 'reservation' | 'settlement';
  readonly outcome: string;
  readonly reason?: string;
  readonly details?: unknown;
}

export type MarketDecisionObserver = (trace: MarketDecisionTrace) => void;

export interface WindowRow {
  season_id: string;
  league_id: string;
  phase: OffseasonPhase;
  round: number;
  seed: number;
  policy_version: string;
  paused: number;
  force_round: number;
  revision: number;
  next_due: number | null;
  blocked_reason: string | null;
}
export interface TickWindow {
  tick_id: number;
  season_id: string;
  phase: 'renewing' | 'market';
  round: number;
  revision: number;
  draft_revision: number;
}
export interface ClubData {
  enforcer?: boolean;
  cohesion?: {
    readonly version: string;
    readonly roster: readonly CohesionPerson[];
    readonly marketShare: number;
    readonly fits: Readonly<Record<string, CohesionFit>>;
  };
  classification: LeagueClass;
  /** Optional for tick snapshots created before club style entered the market model. */
  style?: ClubStyle;
  policy: ClubPolicy;
  frontOffice?: FrontOfficePolicyRecord;
  effectiveFrontOffice?: EffectiveFrontOfficePolicy;
  organizationRootId?: string;
  lowerClassExperience?: Readonly<Record<string, boolean>>;
  assignmentContexts?: Readonly<
    Record<
      string,
      { classification: LeagueClass; city: PlayerSnapshot['affinity']['city']; revision: number }
    >
  >;
  privateFarmExperience?: Readonly<Record<string, boolean>>;
  privateEvidenceCutoffYear?: number;
  privateFarmPerformance?: Readonly<Record<string, PrivateFarmPerformance | null>>;
  city: PlayerSnapshot['affinity']['city'];
  roster: readonly {
    id: string;
    role: 'batter' | 'pitcher';
    slot: number;
    profile: PlayerSnapshot['base'];
  }[];
}
export interface TickClub {
  tick_id: number;
  team_id: string;
  season_id: string;
  team_revision: number;
  budget_revision: number;
  data: string;
  candidates: string;
  cursor: number;
  evaluated: string;
  collected: number;
}
export interface TickPlayer {
  award_effect?: string | null;
  player_id: string;
  player_revision: number;
  role: 'batter' | 'pitcher';
  source_team_id: string | null;
  employer_team_id: string | null;
  source_slot: number | null;
  last_team_id: string | null;
  base: string;
  readiness: string | null;
  time_overrides?: string | null;
  time_burden?: number | null;
  evidence: string | null;
}
export interface Candidate {
  cohesion?: {
    readonly version: string;
    readonly marketShare: number;
    readonly components: CohesionFit;
  };
  snapshot: PlayerSnapshot;
  valuation: MarketValuation;
  preferences: PlayerPreferences;
  need: RoleNeed;
  lastTeamId: string | null;
  reservationSalary: number;
}
export interface Proposal extends PlayerOffer {
  playerId: string;
  playerRevision: number;
  teamRevision: number;
  budgetRevision: number;
  draftRevision: number;
  windowRevision: number;
  slot: number;
  preferences: PlayerPreferences;
}
