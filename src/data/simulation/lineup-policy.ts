import type { LineupPolicy } from '#simulation/models/lineup-policy';

// Controls lineup changes, player rest, and how player value guides selection.
export const standardLineupPolicy = {
  // Identifies this lineup behavior version.
  version: 1,
  // Sets when players rest and how much value can be traded for rest.
  rest: {
    // Sets consecutive starts before a player rests.
    consecutiveStarts: 9,
    // Sets consecutive field starts before a player rests.
    consecutiveFieldStarts: 7,
    // Sets consecutive catcher starts before a player rests.
    consecutiveCatcherStarts: 4,
    // Sets catcher outs before a player rests.
    catcherOuts: 108,
    // Sets the chance of resting a player during a scheduled break.
    scheduledBreakRelief: 0.25,
    // Limits the value lost when resting a player.
    maximumValueDrop: 0.06,
  },
  // Bonus applied when a batter faces a pitcher of the opposite hand.
  oppositeHandBonus: 0.016,
  // Minimum value gap before replacing a player in the lineup.
  changeThreshold: 0.006,
  // Minimum value gap before changing the batting order.
  orderThreshold: 0.006,
  // Scales player value when selecting postseason lineups.
  postseasonMultiplier: 1.4,
  // Minimum plate appearances before season stats affect player value.
  minimumSeasonPA: 120,
  // Limits the share of lineup value from season statistics.
  maximumSeasonWeight: 0.2,
  // Sets the maximum chance that an Experimental player changes to an untrained fielding position.
  experimentalPositionChance: 0.2,
} satisfies LineupPolicy;
