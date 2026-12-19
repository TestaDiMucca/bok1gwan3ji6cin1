// Bound the total extra or reduced cold recovery in one game.
export const cohesionRecoveryLimit = 0.5;

export const cohesionPolicy = {
  // Identify the calculation saved with game and market snapshots.
  version: 'cohesion-v1',
  // Reward shared interests by their share of the combined interest list.
  sharedInterest: 0.25,
  // Reduce fit when both teammates have Hothead.
  hothead: 0.25,
  // Reduce fit when a teammate outperforms a player with Jealousy.
  jealousy: 0.25,
  // Support each player once, using the strongest other leader.
  leadership: 0.15,
  // Ignore small samples when comparing recent performance.
  minimumOpportunities: 20,
  // Show strained below this average.
  strainedThreshold: -0.05,
  // Show supportive above this average. Generated interests often raise the average.
  supportiveThreshold: 0.12,
  // Scale the extra or reduced recovery in innings by individual fit.
  recoveryInnings: cohesionRecoveryLimit,
  // Limit the ranking change to this share of role ability.
  marketShare: 0.05,
} as const;
