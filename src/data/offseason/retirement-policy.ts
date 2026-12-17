/** Controls retirement after completed markets. */
export const retirementPolicy = {
  // Protect players through their first two eligible markets.
  protectedMarkets: 2,
  // Raise the chance after the fifth eligible market.
  increasedChanceAfter: 5,
  // Set the chance on the third market and add this amount on each later market.
  initialChance: 0.08,
  chancePerMarket: 0.07,
  // Add this chance after the increased-chance threshold.
  lateBonus: 0.12,
  // Older players retire more often. Each year above this age adds the stated chance.
  ageReference: 30,
  ageWeight: 0.008,
  // Stronger players retire less often.
  abilityWeight: 0.12,
  // A larger unsigned pool increases retirement pressure up to this share.
  surplusWeight: 0.06,
  // Keep a chance below certainty so a draw can preserve a player.
  maximumChance: 0.75,
  // Keep enough distinct players for both scrub lineups.
  minimumScrubPlayers: 18,
  // Protect two players at each field position and two pitchers when available.
  minimumPerPosition: 2,
  // Limit retirement decisions per writer transaction.
  batchSize: 64,
} as const;
