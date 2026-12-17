import type { ManagerTraits } from './manager.ts';
import type { Position } from '#models/exhibition';

export interface PreferredPlayer {
  readonly id: string;
  readonly position: Position;
}

export interface ManagerStrategyTuning {
  readonly form?: ManagerFormTuning;
  readonly version: 1;
  readonly normalPA: number;
  readonly passivePA: number;
  readonly shortLeashPA: number;
  readonly normalCooldown: number;
  readonly passiveCooldown: number;
  readonly shortLeashCooldown: number;
  readonly recentPA: number;
  readonly passiveRecentPA: number;
  readonly evaluationWeight: number;
  readonly researchWeight: number;
  readonly evaluationUncertainty: number;
  readonly shortLeashThreshold: number;
  readonly cautionWeight: number;
  readonly orderPasses: number;
  readonly reversalMargin: number;
  readonly adaptabilityEffect: number;
  readonly tacticsFloor: number;
  readonly tacticsScale: number;
  readonly orderOnBaseFallback: number;
  readonly slumpDeficit: number;
  readonly slumpValueDrop: number;
  readonly slumpCooldown: number;
  readonly game?: ManagerGameDecisionTuning;
  readonly rotation?: RotationStrategyTuning;
  readonly orderRoles: readonly (readonly [number, number])[];
}

export interface ManagerFormTuning {
  readonly version: 1;
  readonly streak: number;
  readonly streakChance: number;
  readonly lowerTierMultiplier: number;
  readonly magnitude: number;
  readonly evaluationChance: number;
  readonly callupChance: number;
  readonly callupMagnitude: number;
  readonly innings: readonly [number, number];
}

export interface ManagerGameDecisionTuning {
  readonly tacticsScale: number;
  readonly staffManagementScale: number;
  readonly leadershipRecoveryScale: number;
  readonly leadershipResponseScale: number;
  readonly maximumLeadershipResponseBias: number;
}

export interface ManagerGameEffects {
  readonly tactics: number;
  readonly staffManagement: number;
  readonly leadership: number;
  readonly leadershipRecovery: number;
  readonly leadershipResponse: number;
  readonly maximumLeadershipResponseBias: number;
}

export interface StrategyPolicy {
  readonly tuning: ManagerStrategyTuning;
  readonly version: 1;
  readonly minimumPA: number;
  readonly recentPA: number;
  readonly cooldownGames: number;
  readonly evaluationWeight: number;
  readonly evaluationUncertainty: number;
  readonly orderThreshold: number;
  readonly performanceThreshold: number;
  readonly changeThreshold: number;
  readonly maxOrderPasses: number;
  readonly reversalMargin: number;
  readonly game?: ManagerGameEffects;
}
export interface ManagerWorkingPlan {
  readonly version: 1;
  readonly baseline: string;
  readonly managerId: string | null;
  readonly managerRevision: number;
  readonly workingRevision?: number;
  readonly completedGames: number;
  readonly lineup: readonly PreferredPlayer[];
  readonly rotation: readonly string[];
  readonly nextDue: readonly string[];
  readonly changedAt: Readonly<Record<string, number>>;
  readonly pitchingEvidence?: Readonly<Record<string, PitchingEvidence>>;
  readonly rotationChangedAt?: number;
  readonly deferredStarts?: Readonly<Record<string, number>>;
  readonly temporaryAt?: Readonly<Record<string, number>>;
}
export interface FrozenManagerStrategy {
  readonly policy: StrategyPolicy;
  readonly managerId: string | null;
  readonly managerRevision: number;
  readonly traits: ManagerTraits;
  readonly plan: ManagerWorkingPlan;
  readonly preferredLineup?: readonly PreferredPlayer[];
  readonly persistentChanges?: readonly string[];
  readonly pitcherQuality?: Readonly<Record<string, number>>;
  readonly injuredPitchers?: readonly string[];
  readonly pitchingPlan?: PitchingPlan;
  readonly temporaryChanges?: readonly string[];
}

export interface RotationStrategyTuning {
  readonly normalStarts: number;
  readonly passiveStarts: number;
  readonly shortLeashStarts: number;
  readonly normalBF: number;
  readonly passiveBF: number;
  readonly shortLeashBF: number;
  readonly normalCooldown: number;
  readonly passiveCooldown: number;
  readonly shortLeashCooldown: number;
  readonly recentStarts: number;
  readonly seasonWeight: number;
  readonly observationGames: number;
  readonly observationWeight: number;
  readonly priorOpportunities: number;
  readonly qualityGain: number;
  readonly maximumDeferrals: number;
  readonly minimumBudgetFraction: number;
  readonly commandWeight: number;
  readonly whiffWeight: number;
  readonly staminaWeight: number;
  readonly opportunityWeight: number;
  readonly runWeight: number;
  readonly homeRunWeight: number;
  readonly teamFirstRunScale?: number;
  readonly teamFirstSingleEventScale?: number;
  readonly scoutGradeSpread?: number;
  readonly openerPitches: number;
  readonly bullpenPitches: number;
  readonly maximumBullpenRecent: number;
  readonly staffQualityEffect: number;
  readonly baselineOutRate: number;
  readonly coveragePitchScale: number;
  readonly recentUseWeight: number;
}
export interface PitchingEvidence {
  readonly recent?: readonly PitchingStart[];
  readonly starts: number;
  readonly batters: number;
  readonly outs: number;
  readonly runs: number;
  readonly walks: number;
  readonly strikeouts: number;
  readonly homeRuns: number;
  readonly pitches: number;
}
export interface PitchingPlan {
  readonly version: 1;
  readonly kind: 'rotation' | 'alternative' | 'opener' | 'bullpen' | 'shortage';
  readonly dueId: string | null;
  readonly starterId: string;
  readonly reason: 'due' | 'injury' | 'rest' | 'performance' | 'staffShortage';
  readonly reliefOrder: readonly string[];
  readonly rotationParticipants: readonly string[];
  readonly openerBudget?: number;
}

export interface PitchingStart {
  readonly batters: number;
  readonly outs: number;
  readonly runs: number;
  readonly walks: number;
  readonly strikeouts: number;
  readonly homeRuns: number;
  readonly pitches: number;
}
