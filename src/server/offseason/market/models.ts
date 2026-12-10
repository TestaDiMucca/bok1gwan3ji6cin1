import type { OffseasonPhase } from '#models/offseason';
import type { LeagueClass } from '#models/league/classification';
import type { PlayerSnapshot } from '#server/offseason/snapshots/player';
import type {
  RoleNeed,
  MarketValuation,
  PlayerPreferences,
  PlayerOffer,
} from '#server/offseason/evaluation/models';
import type { ClubPolicy } from '#data/offseason/market-policy';

export type OffseasonWrite =
  | { readonly kind: 'open'; readonly seasonId: string; readonly now: number }
  | { readonly kind: 'step'; readonly now: number }
  | {
      readonly kind: 'control';
      readonly seasonId: string;
      readonly revision: number;
      readonly action: 'pause' | 'resume' | 'advance';
      readonly now: number;
    }
  | { readonly kind: 'world-pause'; readonly paused: boolean; readonly now: number }
  | { readonly kind: 'block'; readonly seasonIds: readonly string[] }
  | {
      readonly kind: 'policy';
      readonly teamId: string;
      readonly revision: number;
      readonly policy: ClubPolicy;
    };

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
  classification: LeagueClass;
  policy: ClubPolicy;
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
  player_id: string;
  player_revision: number;
  role: 'batter' | 'pitcher';
  source_team_id: string | null;
  last_team_id: string | null;
  base: string;
  readiness: string | null;
  evidence: string | null;
}
export interface Candidate {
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
