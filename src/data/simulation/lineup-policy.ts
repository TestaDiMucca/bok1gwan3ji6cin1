import type { LineupPolicy } from '#simulation/models/lineup-policy';

export const standardLineupPolicy = {
  version: 1,
  rest: {
    consecutiveStarts: 9,
    consecutiveFieldStarts: 7,
    consecutiveCatcherStarts: 4,
    catcherOuts: 108,
    scheduledBreakRelief: 0.25,
    maximumValueDrop: 0.06,
  },
  oppositeHandBonus: 0.016,
  changeThreshold: 0.006,
  orderThreshold: 0.006,
  postseasonMultiplier: 1.4,
  minimumSeasonPA: 120,
  maximumSeasonWeight: 0.2,
} satisfies LineupPolicy;
