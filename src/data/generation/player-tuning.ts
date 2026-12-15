// Controls how often generated players have utility or two-way skills.
export const playerGeneration = {
  // Sets the chance of generating a utility player.
  utilityChance: 0.08,
  // Raises the utility chance for bench players.
  benchUtilityMultiplier: 1.2,
  // Sets the chance of generating elevated traits.
  elevatedTraitsChance: 0.02,
  // Sets the bonus applied to elevated traits.
  elevatedTraitsBonus: 0.35,
  // Sets the chance of generating a two-way player.
  twoWayChance: 0.001,
  // Sets the two-way chance for newly generated Moon club rosters.
  moonTwoWayChance: 0.02,
  // Sets the chance that a two-way player is in a DH league.
  twoWayDhChance: 0.9,
  // Scales the penalty applied to two-way players.
  twoWayPenaltyScale: 0.5,
} as const;
