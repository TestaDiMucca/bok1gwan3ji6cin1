import type { CohesionBand } from './cohesion.ts';
import type { FrontOfficeQuirkKey } from './front-office.ts';

export interface ManagedTeamIndicators {
  readonly quirks: readonly FrontOfficeQuirkKey[];
  readonly cohesion?: CohesionBand;
  readonly salaryShare?: number;
}
