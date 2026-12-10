export interface ManagerPolicy {
  readonly version: 1;
  readonly fatigue: number;
  readonly command: number;
  readonly exposure: number;
  readonly leverage: number;
  readonly preservation: number;
  readonly benchDepth: number;
  readonly hookThreshold: number;
  readonly pinchHitThreshold: number;
  readonly pinchRunThreshold: number;
  readonly defenseThreshold: number;
}

export interface StaffTuning {
  readonly fatigueConsequences?: FatigueConsequences;
  readonly budgets: Readonly<
    Record<'starter' | 'long' | 'short', readonly [neutral: number, spread: number]>
  >;
  readonly fatigueStart: number;
  readonly fatigueSpan: number;
  readonly scatterIncrease: number;
  readonly commandWindow: number;
  readonly commandMissThreshold: number;
  readonly recentPitchCost: number;
  readonly maxRecentCost: number;
  readonly manager: ManagerPolicy;
  readonly substitutions?: SubstitutionPolicy;
}

export interface FatigueConsequences {
  readonly version: 1;
  readonly injuryChance: number;
  readonly maximumInjuryChance: number;
  readonly overloadSpan: number;
  readonly workhorseReduction: number;
}

export interface SubstitutionPolicy {
  readonly battingPlatoon: number;
  readonly reliefPlatoon: number;
  readonly scarceCoverage: number;
  readonly offensiveDefenseCost: number;
  readonly defensiveBattingCost: number;
  readonly lengthFit: number;
  readonly shortOutingPitches: number;
  readonly longOutingPitches: number;
  readonly nonDh?: {
    readonly reliefPinchHitFromEnd: number;
    readonly reliefPinchHitMargin: number;
    readonly keepLongReliefBeforeLate: boolean;
    readonly doubleSwitchMinimumDelay: number;
    readonly doubleSwitchMaximumValueDrop: number;
    readonly doubleSwitchMargin: number;
    readonly doubleSwitchBulkOnly: boolean;
  };
}
