import type { LeagueClass } from '#models/league/classification';
import type { ClubMarketPreferences } from '#models/front-office';
import { initialFinancialPolicy } from './financial-policy.ts';

export type ClubPolicy = ClubMarketPreferences;
/** Sets team priorities used to evaluate and negotiate offseason contracts. */
export const defaultClubPolicy: ClubPolicy = {
  spendingAggressiveness: 0.5,
  continuity: 0.5,
  battingPriority: 0.5,
  pitchingPriority: 0.5,
  defensePriority: 0.5,
  willingnessToChange: 0.5,
  rolePriorities: { lineup: 0.5, bench: 0.5, rotation: 0.5, bullpen: 0.5 },
};

export interface MarketPolicy {
  readonly version: string;
  readonly renewalRounds: number;
  readonly marketRounds: number;
  readonly roundDelayMs: number;
  readonly shortlistLimit: number;
  readonly candidateLimit: number;
  readonly evaluationBatchSize: number;
  readonly minimumSalary: number;
  readonly classConfidence: Readonly<Record<LeagueClass, number>>;
  readonly prestige: Readonly<Record<LeagueClass, number>>;
  readonly opportunity: Readonly<Record<'lineup' | 'bench' | 'rotation' | 'bullpen', number>>;
  readonly expected: {
    readonly lineupPA: number;
    readonly benchPA: number;
    readonly rotationOuts: number;
    readonly bullpenOuts: number;
    readonly lineupFieldingOuts: number;
    readonly benchFieldingOuts: number;
  };
  readonly battingAbilityShare: number;
  readonly abilityUnits: number;
  readonly abilityWAR: number;
  readonly historicalCap: number;
  readonly fieldingCap: number;
  readonly upsideCap: number;
  readonly battingPriorPA: number;
  readonly pitchingPriorOuts: number;
  readonly fieldingPriorChances: number;
  readonly unitsPerWAR: number;
  readonly salaryPerUnit: number;
  readonly nativeCeiling: number;
  readonly readinessSpan: number;
  readonly maximumTerm: number;
  readonly minimumOfferFactor: { readonly low: number; readonly high: number };
  readonly minimumUtility: number;
  readonly tiePrecision: number;
  readonly spendingRange: number;
  readonly rolePriorityRange: number;
  /** Maximum share of role ability that a matching club style may add to candidate value. */
  readonly stylePreferenceRange: number;
  readonly pitchingAbilityWeights: {
    readonly command: number;
    readonly whiff: number;
    readonly stamina: number;
  };
  readonly termWeights: {
    readonly fit: number;
    readonly need: number;
    readonly affinity: number;
    readonly opportunity: number;
  };
  readonly upsideWeights: {
    readonly scouting: number;
    readonly headroom: number;
    readonly recovery: number;
  };
  readonly preferenceWeights: {
    readonly salary: number;
    readonly term: number;
    readonly opportunity: number;
    readonly prestige: number;
    readonly hometown: number;
    readonly scene: number;
    readonly continuity: number;
  };
  readonly preferenceVariation: number;
  /** Maximum utility added to a previous club's offer for a fully Loyal player. */
  readonly loyaltyContinuityBonus: number;
  readonly neutralScoutingPotential: number;
  readonly renewalFitFloor: number;
  readonly renewalFitTurnoverRange: number;
  readonly renewalFitContinuityDiscount: number;
}

/** Controls offseason rounds, candidate ranking, offers, and preferences, not game probabilities. */
export const marketPolicy: MarketPolicy = {
  version: 'offseason-market-v2',
  renewalRounds: 3,
  marketRounds: 12,
  roundDelayMs: 30000,
  shortlistLimit: 8,
  candidateLimit: 48,
  evaluationBatchSize: 8,
  minimumSalary: initialFinancialPolicy.minimumSalary,
  classConfidence: { sun: 1, earth: 0.8, moon: 0.6 },
  prestige: { sun: 1, earth: 0.5, moon: 0 },
  opportunity: { lineup: 1, bench: 0.35, rotation: 1, bullpen: 0.4 },
  expected: {
    lineupPA: 600,
    benchPA: 180,
    rotationOuts: 540,
    bullpenOuts: 180,
    lineupFieldingOuts: 3240,
    benchFieldingOuts: 810,
  },
  battingAbilityShare: 0.8,
  abilityUnits: 100,
  abilityWAR: 3,
  historicalCap: 0.1,
  fieldingCap: 0.02,
  upsideCap: 0.05,
  battingPriorPA: 200,
  pitchingPriorOuts: 150,
  fieldingPriorChances: 100,
  unitsPerWAR: 5,
  salaryPerUnit: 0.6,
  nativeCeiling: 0.25,
  readinessSpan: 0.75,
  maximumTerm: initialFinancialPolicy.maximumTerm,
  minimumOfferFactor: { low: 0.65, high: 1.05 },
  minimumUtility: 0.35,
  tiePrecision: 1e9,
  spendingRange: 0.2,
  rolePriorityRange: 0.1,
  // A fully aligned trait adds at most 6% of role ability; zero removes style preference.
  stylePreferenceRange: 0.06,
  pitchingAbilityWeights: { command: 0.4, whiff: 0.4, stamina: 0.2 },
  termWeights: { fit: 0.35, need: 0.25, affinity: 0.25, opportunity: 0.15 },
  upsideWeights: { scouting: 1 / 3, headroom: 1 / 3, recovery: 1 / 3 },
  preferenceWeights: {
    salary: 3,
    term: 1,
    opportunity: 2,
    prestige: 1,
    hometown: 1,
    scene: 1,
    continuity: 0.3,
  },
  preferenceVariation: 2,
  loyaltyContinuityBonus: 0.08,
  neutralScoutingPotential: 0.5,
  renewalFitFloor: 0.2,
  renewalFitTurnoverRange: 0.3,
  renewalFitContinuityDiscount: 0.1,
};
