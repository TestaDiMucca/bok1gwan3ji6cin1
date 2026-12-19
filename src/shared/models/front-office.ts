export const frontOfficeQuirkKeys = [
  'stingy',
  'bigSpender',
  'cashCow',
  'homegrown',
  'bargainHunter',
  'contender',
  'depthFirst',
  'secondChances',
  'cohesion',
] as const;

export type FrontOfficeQuirkKey = (typeof frontOfficeQuirkKeys)[number];

export interface FrontOfficeQuirk {
  readonly key: FrontOfficeQuirkKey;
  readonly strength: number;
}

export interface FrontOfficeQuirkDefinition {
  readonly key: FrontOfficeQuirkKey;
  readonly hooks: readonly ('salary' | 'candidate' | 'need' | 'renewal' | 'eligibility')[];
  readonly conflict?: FrontOfficeQuirkKey;
  readonly strength: readonly [number, number];
}

export interface ClubMarketPreferences {
  readonly spendingAggressiveness: number;
  readonly continuity: number;
  readonly battingPriority: number;
  readonly pitchingPriority: number;
  readonly defensePriority: number;
  readonly willingnessToChange: number;
  readonly rolePriorities: Readonly<Record<'lineup' | 'bench' | 'rotation' | 'bullpen', number>>;
}

export interface EffectiveFrontOfficePolicy {
  /** The current five market preferences after the quirks are composed once. */
  readonly market: ClubMarketPreferences;
  readonly annualSalaryCapRate: number | null;
  readonly candidatePerformanceWeight: number;
  readonly upsideWeight: number;
  readonly organizationPreference: number;
  readonly depthPreference: number;
  readonly cohesionPreference?: number;
  readonly valueCeilingMultiplier: number;
  readonly valueEfficiencyWeight: number;
  readonly requiresLowerClassExperience: boolean;
  readonly version: string;
}

export interface FrontOfficePolicyRecord {
  readonly revision: number;
  readonly seed: number;
  readonly quirks: readonly FrontOfficeQuirk[];
}
