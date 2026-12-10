import type { LeagueClass } from '#models/league/classification';

export interface FinancialPolicy {
  readonly version: string;
  readonly minimumSalary: number;
  readonly baseBudgets: Readonly<Record<LeagueClass, number>>;
  readonly budgetVariation: number;
  readonly initialPayrollShare: number;
  readonly maximumTerm: number;
  readonly rosterTargets: Readonly<Record<'batter' | 'pitcher', number>>;
}

/** Sets starting club budgets, payroll, salaries, and roster targets. */
export const initialFinancialPolicy: FinancialPolicy = {
  version: 'offseason-finance-v1',
  minimumSalary: 5,
  baseBudgets: { sun: 1000, earth: 600, moon: 350 },
  budgetVariation: 0.1,
  initialPayrollShare: 0.7,
  maximumTerm: 5,
  rosterTargets: { batter: 13, pitcher: 12 },
};
