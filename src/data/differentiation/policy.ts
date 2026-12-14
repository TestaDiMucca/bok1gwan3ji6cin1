import type { DifferentiationPolicy } from '#models/differentiation';
/** Controls player forms, reactions, and workload injuries. */
export const differentiationPolicy = {
  // Identifies this behavior version.
  id: 'differentiation-v2',
  // Minimum performance samples needed before a player can receive a form.
  minimumOpportunities: 20,
  // Base chance that an eligible player receives a hot or cold form.
  formChance: 0.025,
  // Caps the extra form chance from performance above or below expectation.
  reactiveChance: 0.06,
  // Innings to wait after a form ends before assigning another one.
  cooldownInnings: 27,
  // Shortest duration of a hot or cold form, in innings.
  minimumDuration: 27,
  // Longest duration of a hot or cold form, in innings.
  maximumDuration: 108,
  // Sets the size of the hot or cold effect.
  formStrength: 0.09,
  // Caps how much a form can change a decision.
  maximumDecisionEffect: 0.18,
  // Minimum eligible players needed for relative comparison (the death of joy) effects.
  minimumComparisonGroup: 10,
  // Appearances after which opening performance no longer affects the player.
  openingAppearances: 8,
  // Base chance of a workload injury before workload and traits are applied.
  workloadInjuryChance: 0.003,
  // Pitch count that produces one full workload unit.
  workloadPitchThreshold: 100,
  // Consecutive starts that produce one full workload unit.
  workloadStartThreshold: 8,
  // Minimum and maximum games missed after a workload injury.
  injuryGames: [1, 6] as const,
  // Base chance for a Journeyman to receive a postgame hot streak; quirk strength scales it.
  journeymanHotChance: 0.1,
  // Base chance for an eligible Born natural to receive a postgame cold streak.
  bornNaturalColdChance: 0.2,
  // Base chance for an Experimental player in a Sun league to receive a form streak.
  experimentalStreakChance: 0.1,
  // Sets the duration of Journeyman and Born natural streaks, in innings.
  quirkStreakInnings: 18,
  // Multiplies the normal hot or cold form magnitude for quirk-granted streaks.
  quirkStreakMultiplier: 2,
  // Shortest duration of an Experimental Sun-tier streak, in innings.
  experimentalStreakMinimumInnings: 3,
  // Longest duration of an Experimental Sun-tier streak, in innings.
  experimentalStreakMaximumInnings: 6,
} as const satisfies DifferentiationPolicy;
