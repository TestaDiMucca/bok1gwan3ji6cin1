import type { InjuryTuning } from '#simulation/models/injury-tuning';

// Controls injury chances and games missed by player role.
export const standardInjuries = {
  // Identifies this injury behavior version.
  version: 1,
  // Sets pitcher injury chance and recovery length.
  pitcher: {
    // Sets the base chance of a pitcher injury.
    chance: 0.00055,
    // Sets the minimum and maximum games missed.
    gamesOut: [5, 18],
  },
  // Sets batter injury chance and recovery length.
  batter: {
    // Sets the base chance of a batter injury.
    chance: 0.0005,
    // Sets the minimum and maximum games missed.
    gamesOut: [3, 14],
  },
  // Sets runner injury chance and recovery length.
  runner: {
    // Sets the base chance of a runner injury.
    chance: 0.00035,
    // Sets the minimum and maximum games missed.
    gamesOut: [3, 14],
  },
  // Sets fielder injury chance and recovery length.
  fielder: {
    // Sets the base chance of a fielder injury.
    chance: 0.00028,
    // Sets the minimum and maximum games missed.
    gamesOut: [3, 14],
  },
} satisfies InjuryTuning;
