import type { ManagerFormTuning } from '#models/league/manager-strategy';

export const managerFormTuning = {
  version: 1,
  // Check when a club first reaches this many consecutive wins or losses.
  streak: 5,
  // Set the maximum chance at the strongest or weakest combined traits.
  streakChance: 0.2,
  // Double the streak response in Earth and Moon leagues.
  lowerTierMultiplier: 2,
  // Set the size of a team hot or cold form.
  magnitude: 0.15,
  // Set the maximum chance that Evaluation halves team cold form.
  evaluationChance: 0.4,
  // Set the maximum chance that a called-up player receives hot form.
  callupChance: 0.7,
  // Set the size of the called-up player's hot form.
  callupMagnitude: 0.3,
  // Use three to five nine-inning games as the form duration.
  innings: [27, 45],
} as const satisfies ManagerFormTuning;
