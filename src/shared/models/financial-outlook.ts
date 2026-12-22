export interface FinancialOutlook {
  readonly rows: readonly {
    readonly ordinal: number;
    readonly funding: number | null;
    readonly source: 'frozen' | 'priorProjection' | 'currentBudget' | null;
    readonly sourceOrdinal: number | null;
    readonly active: number;
    readonly released: number;
    readonly reserved: number;
    readonly available: number | null;
  }[];
  readonly income: readonly {
    readonly ordinal: number;
    readonly ticketUnits: number | null;
    readonly sponsorship: number | null;
  }[];
}
