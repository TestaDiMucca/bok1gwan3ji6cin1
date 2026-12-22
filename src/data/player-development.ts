export const playerDevelopmentPolicy = {
  version: 'position-development-v2',
  // Keep existing addition and removal draws stable across policy revisions.
  randomStream: 'position-development-v1',
  // Require this many ordinary plate appearances before a position review.
  minimumPlateAppearances: 20,
  // Allow a review after this much ordinary defensive time even with few plate appearances.
  minimumDefensiveOuts: 162,
  // A higher chance gives eligible players more chances to learn one related position. Zero disables additions.
  additionChance: 0.15,
  // Keep a used position when it has at least this many outs before removing an unused one.
  retainedPositionOuts: 54,
  // Require this many DH starts before making DH a player's primary role.
  minimumDhStarts: 20,
} as const;
