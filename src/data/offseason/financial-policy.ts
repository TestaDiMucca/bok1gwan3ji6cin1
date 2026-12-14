import type { LeagueClass } from '#models/league/classification';

export interface FinancialPolicy {
  readonly version: string;
  readonly fundingVersion: string;
  readonly budgetDrawVersion: string;
  readonly minimumSalary: number;
  readonly baseBudgets: Readonly<Record<LeagueClass, number>>;
  readonly budgetVariation: number;
  readonly budgetQuirkShift: number;
  readonly populationReference: Readonly<Record<LeagueClass, number>>;
  readonly populationElasticity: number;
  readonly populationBounds: readonly [number, number];
  readonly capacityReference: Readonly<Record<LeagueClass, number>>;
  readonly capacityElasticity: number;
  readonly capacityBounds: readonly [number, number];
  readonly eventVenueRevenueBonus: number;
  readonly initialPayrollShare: number;
  readonly maximumTerm: number;
  readonly rosterTargets: Readonly<Record<'batter' | 'pitcher', number>>;
}

/** Sets starting club budgets, payroll, salaries, and roster targets. */
export const initialFinancialPolicy: FinancialPolicy = {
  version: 'offseason-finance-v1',
  fundingVersion: 'club-funding-v3',
  budgetDrawVersion: 'club-funding-v2',
  minimumSalary: 5,
  baseBudgets: { sun: 1000, earth: 600, moon: 350 },
  // Set the seeded base factor to a 5.02x ratio, matching final 2025 MLB payrolls.
  // City, park and affordability adjustments change the final budget ratio.
  budgetVariation: 0.668,
  // Shift the average budget by up to 3% of its tier base for a full-strength spending quirk.
  budgetQuirkShift: 0.03,
  populationReference: { sun: 100000, earth: 32000, moon: 4000 },
  populationElasticity: 0.1,
  populationBounds: [0.75, 1.25],
  capacityReference: { sun: 30000, earth: 12000, moon: 4000 },
  capacityElasticity: 0.05,
  capacityBounds: [0.9, 1.1],
  eventVenueRevenueBonus: 0.04,
  initialPayrollShare: 0.7,
  maximumTerm: 5,
  rosterTargets: { batter: 13, pitcher: 12 },
};
