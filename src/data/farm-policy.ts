import type { FarmRosterPolicy } from '#models/farms';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';

export const farmRosterPolicy: FarmRosterPolicy = {
  targets: initialFinancialPolicy.rosterTargets,
  minimumSalary: initialFinancialPolicy.minimumSalary,
  fixedAllowance:
    (initialFinancialPolicy.rosterTargets.batter + initialFinancialPolicy.rosterTargets.pitcher) *
    initialFinancialPolicy.minimumSalary,
  bootstrapSeed: 83117,
};

// Limit each automatic farm to one outside acquisition per completed market.
export const farmMarketPolicy = { acquisitionsPerMarket: 1 } as const;

export const farmDecisionPolicy = {
  minimumBattingPA: 120,
  minimumPitchingOuts: 90,
  performanceScale: { batter: 0.2, pitcher: 2 },
  performancePrior: { batter: 240, pitcher: 180 },
  performanceWeight: 0.08,
  minimumPerformanceSignal: 0.15,
  minimumProjectionGain: 0.04,
  minimumOpportunityGames: 20,
  underusedBattingPA: 40,
  underusedStarterStarts: 2,
  underusedReliefAppearances: 3,
  cooldownDays: 7,
  // Accelerated seasons advance by committed club games.
  cooldownGames: 7,
  // Require another block of exposure after a qualifying negative observation.
  sustainedBattingPA: 20,
  sustainedPitchingOuts: 15,
  // Team form stores the last ten committed ordinary games.
  minimumClubRecordGames: 10,
  // Club preferences can shift the required projection gain by at most one point each.
  inclinationGainAdjustment: 0.01,
  recordGainAdjustment: 0.01,
  maximumMovesPerDecision: 1,
} as const;

export const farmClassBelow = {
  sun: 'earth',
  earth: 'moon',
  moon: null,
} as const;
