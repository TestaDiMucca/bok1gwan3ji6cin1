export interface LineupWorkload {
  readonly recentBatting?: ReadonlyMap<string, LineupBattingStats>;
  readonly recent: ReadonlyMap<string, RecentLineupWorkload>;
  readonly seasonBatting: ReadonlyMap<string, LineupBattingStats>;
  readonly historicalBatting?: ReadonlyMap<string, LineupBattingStats>;
  readonly scheduledBreak?: boolean;
}

export interface RecentLineupWorkload {
  readonly consecutiveStarts: number;
  readonly consecutiveFieldStarts: number;
  readonly consecutiveCatcherStarts: number;
  readonly catcherOuts?: number;
}

export interface LineupBattingStats {
  readonly plateAppearances: number;
  readonly onBase: number;
  readonly slugging: number;
}

export interface LineupPolicy {
  readonly version: 1;
  readonly rest: {
    readonly consecutiveStarts: number;
    readonly consecutiveFieldStarts: number;
    readonly consecutiveCatcherStarts: number;
    readonly catcherOuts: number;
    readonly scheduledBreakRelief: number;
    readonly maximumValueDrop: number;
  };
  readonly oppositeHandBonus: number;
  readonly changeThreshold: number;
  readonly orderThreshold: number;
  readonly postseasonMultiplier: number;
  readonly minimumSeasonPA: number;
  readonly maximumSeasonWeight: number;
  readonly experimentalPositionChance?: number;
  /** Sets the chance of moving the weakest non-DH hitter to ninth. */
  readonly weakestNonDhNinthChance?: number;
  readonly regulars?: {
    readonly performanceThreshold: number;
    readonly preferredStarterEdge: number;
    readonly secondRestMinimumLoad: number;
    readonly dhFieldStarts: number;
  };
  readonly rotation?: RotationPolicy;
}

export interface RotationPolicy {
  readonly longOutingPitches: number;
  readonly minimumStartGap: number;
  readonly minimumStartHours: number;
  readonly minimumReliefGap: number;
  readonly minimumReliefHours: number;
  readonly protectNext: number;
}
