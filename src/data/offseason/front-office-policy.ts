import type { FrontOfficeQuirkKey } from '#models/front-office';

export const frontOfficePolicy = {
  version: 'front-office-v1',
  seed: 91847,
  countWeights: [
    { count: 0, weight: 4 },
    { count: 1, weight: 5 },
    { count: 2, weight: 2 },
  ],
  quirkWeights: {
    stingy: 1,
    bigSpender: 1,
    cashCow: 1,
    homegrown: 1,
    bargainHunter: 1,
    contender: 1,
    depthFirst: 1,
    secondChances: 0.5,
    cohesion: 1,
  } satisfies Record<FrontOfficeQuirkKey, number>,
  effects: {
    spendingShift: 0.2,
    cashCowSpendingShift: 0.1,
    candidatePerformanceReduction: 0.3,
    contenderUpsideReduction: 0.6,
    homegrownPreference: 0.35,
    depthPreference: 0.3,
    bargainCeilingReduction: 0.25,
    bargainEfficiencyWeight: 0.35,
    stingyAnnualSalaryLimit: 0.1,
  },
} as const;
