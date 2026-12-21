import type { Position } from '#models/exhibition';
import type { LeagueClass } from '#models/league/classification';
import type { ClubStyle } from '#models/league/league';
import type { PlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import type { ClubPolicy } from '#data/offseason/market-policy';
export type { ClubPolicy } from '#data/offseason/market-policy';

export type MarketRole = 'lineup' | 'bench' | 'rotation' | 'bullpen';
export interface RoleNeed {
  readonly enforcer?: boolean;
  readonly role: MarketRole;
  readonly position?: Position;
  readonly classification: LeagueClass;
  readonly need?: number;
  readonly clubPolicy?: ClubPolicy;
  readonly style?: ClubStyle;
}
export interface MarketValuation {
  readonly playerId: string;
  readonly teamId: string;
  readonly policyVersion: string;
  readonly legal: boolean;
  readonly ability: number;
  readonly historyAdjustment: number;
  readonly upsideAdjustment: number;
  readonly styleAdjustment: number;
  readonly value: number;
  readonly salaryAnchor: number;
  readonly opportunity: number;
  readonly fit: number;
  readonly seasons: number;
  readonly evidence: PlayerSnapshot['evidence'];
}
export interface PlayerPreferences {
  readonly policyVersion: string;
  readonly salary: number;
  readonly term: number;
  readonly opportunity: number;
  readonly prestige: number;
  readonly hometown: number;
  readonly scene: number;
  readonly continuity: number;
  /** Frozen Loyal strength for this offer, with missing values treated as zero. */
  readonly loyalty?: number;
  readonly minimumSalaryFactor: number;
}
export interface PlayerOffer {
  readonly id: string;
  readonly teamId: string;
  readonly salary: number;
  readonly seasons: number;
  readonly classification: LeagueClass;
  readonly opportunity: number;
  readonly fit: number;
  readonly affinity: { readonly hometown: boolean; readonly scene: number };
  readonly continuity: boolean;
  readonly reservationSalary: number;
}
export const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
export const bounded = (value: number, low = 0, high = 1) =>
  Math.max(low, Math.min(high, finite(value) ? value : 0));
