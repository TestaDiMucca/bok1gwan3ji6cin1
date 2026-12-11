import type { LeagueClass } from '#models/league/classification';

export interface FinancialPolicy {
  readonly version: string;
  readonly fundingVersion: string;
  readonly budgetDrawVersion: string;
  readonly minimumSalary: number;
  readonly baseBudgets: Readonly<Record<LeagueClass, number>>;
  readonly budgetVariation: number;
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
  fundingVersion: 'club-funding-v2',
  budgetDrawVersion: 'club-funding-v1',
  minimumSalary: 5,
  baseBudgets: { sun: 1000, earth: 600, moon: 350 },
  budgetVariation: 0.1,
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
