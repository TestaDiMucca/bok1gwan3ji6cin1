export interface ManagerPolicy {
  /** Selects the manager-policy behavior version. */
  readonly version: 1;
  /** Higher values make fatigue more influential in pitcher-hook decisions. */
  readonly fatigue: number;
  /** Higher values make recent command misses more influential in pitcher-hook decisions. */
  readonly command: number;
  /** Higher values make times-through-the-order more influential in pitcher-hook decisions. */
  readonly exposure: number;
  /** Higher values make high-leverage situations more influential in pitcher-hook decisions. */
  readonly leverage: number;
  /** Higher values make managers more reluctant to replace the current pitcher. */
  readonly preservation: number;
  /** Higher values make managers less likely to spend a bench player on a substitution. */
  readonly benchDepth: number;
  /** Higher values make managers more likely to remove a pitcher. */
  readonly hookThreshold: number;
  /** Higher values make managers less likely to pinch hit. */
  readonly pinchHitThreshold: number;
  /** Higher values make managers less likely to pinch run. */
  readonly pinchRunThreshold: number;
  /** Higher values make managers less likely to make a defensive substitution. */
  readonly defenseThreshold: number;
}

export interface StaffTuning {
  /** Enable individual emergency profiles and candidate judgment. */
  readonly arsenalJudgment?: true;
  /** Effective workload per knuckleball at full specialist strength. */
  readonly knuckleballWorkload?: number;
  /** Sets an emergency position player's ground-ball tendency when they pitch. */
  readonly emergencyPositionPlayerGroundBallTendency?: number;
  /** Enables optional injury exposure when a pitcher exceeds their workload budget. */
  readonly fatigueConsequences?: FatigueConsequences;
  /** Sets each pitcher role's baseline pitch budget and stamina-based adjustment. */
  readonly budgets: Readonly<
    Record<'starter' | 'long' | 'short', readonly [neutral: number, spread: number]>
  >;
  /** Sets the fraction of a pitcher's budget at which fatigue begins to increase. */
  readonly fatigueStart: number;
  /** Sets the budget fraction over which fatigue increases from zero to its maximum. */
  readonly fatigueSpan: number;
  /** Sets how much fatigue increases pitch scatter. */
  readonly scatterIncrease: number;
  /** Sets how many recent pitches are retained for command-based hook decisions. */
  readonly commandWindow: number;
  /** Sets the minimum normalized miss size counted as a command miss. */
  readonly commandMissThreshold: number;
  /** Sets how much each recent pitch reduces a pitcher's workload budget. */
  readonly recentPitchCost: number;
  /** Caps the workload-budget reduction from recent pitches. */
  readonly maxRecentCost: number;
  /** Sets manager effects on pitcher hooks and bench substitutions. */
  readonly manager: ManagerPolicy;
  /** Sets player-value and timing rules for substitutions. */
  readonly substitutions?: SubstitutionPolicy;
}

export interface FatigueConsequences {
  /** Selects the fatigue-consequence behavior version. */
  readonly version: 1;
  /** Sets the injury-chance factor when a pitcher is fatigued and over budget. */
  readonly injuryChance: number;
  /** Caps injury chance from fatigue and workload overload. */
  readonly maximumInjuryChance: number;
  /** Sets the workload-overage scale; higher values make injury chance rise more slowly. */
  readonly overloadSpan: number;
  /** Sets how much the workhorse trait reduces fatigue-related injury chance. */
  readonly workhorseReduction: number;
}

export interface SubstitutionPolicy {
  /** Scales voluntary pinch-hit decisions in continuous batting orders. */
  readonly continuousPinchHitScale?: number;
  /** Adds value to hitters with a favorable handedness matchup. */
  readonly battingPlatoon: number;
  /** Weights handedness matchups when managers choose a relief pitcher. */
  readonly reliefPlatoon: number;
  /** Sets the penalty for losing available coverage at a premium fielding position. */
  readonly scarceCoverage: number;
  /** Sets how much a defensive downgrade reduces a pinch hitter's offensive value. */
  readonly offensiveDefenseCost: number;
  /** Higher values penalize defensive replacements that reduce batting value more. */
  readonly defensiveBattingCost: number;
  /** Weights how closely a relief pitcher's workload budget matches the expected outing. */
  readonly lengthFit: number;
  /** Sets the target workload budget for a short relief outing. */
  readonly shortOutingPitches: number;
  /** Sets the target workload budget for a long relief outing. */
  readonly longOutingPitches: number;
  readonly nonDh?: {
    /** Sets how many regulation innings from the end relief-pitcher pinch hits may begin. */
    readonly reliefPinchHitFromEnd: number;
    /** Sets the largest score deficit for considering a relief-pitcher pinch hit. */
    readonly reliefPinchHitMargin: number;
    /** Enables the preference to pinch hit for eligible relief pitchers. */
    readonly reliefPinchHitPreference?: boolean;
    /** Enables extra relief-pitcher pinch-hit chances; higher adaptability raises them when a double switch is legal. */
    readonly reliefPinchHitAdaptability?: boolean;
    /** Keeps a useful long reliever in the game until the late-inning window. */
    readonly keepLongReliefBeforeLate: boolean;
    /** Sets the minimum batting-slot delay before a double-switch target is due. */
    readonly doubleSwitchMinimumDelay: number;
    /** Sets the maximum acceptable value loss when choosing a double switch. */
    readonly doubleSwitchMaximumValueDrop: number;
    /** Legacy run limit for frozen profiles; new profiles use the game's blowout margin. */
    readonly doubleSwitchMargin?: number;
    /** Restricts double switches to non-short-relief pitchers. */
    readonly doubleSwitchBulkOnly: boolean;
  };
}
