import type { DifferentiationPolicy } from '#models/differentiation';
/** Candidate policies; the full-season release/calibration pass is slice package 6. */
export const differentiationPolicy = {
  id: 'differentiation-v1',
  minimumOpportunities: 20,
  formChance: 0.025,
  reactiveChance: 0.06,
  cooldownInnings: 27,
  minimumDuration: 27,
  maximumDuration: 108,
  formStrength: 0.09,
  maximumDecisionEffect: 0.18,
  minimumComparisonGroup: 10,
  openingAppearances: 8,
  workloadInjuryChance: 0.003,
  workloadPitchThreshold: 100,
  workloadStartThreshold: 8,
  injuryGames: [1, 4] as const,
} as const satisfies DifferentiationPolicy;
