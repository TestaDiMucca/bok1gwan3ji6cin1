import type { CityTier } from '#models/world-enrichment';
import type { BusinessSize } from '#models/city-economy';

export const cityEconomyPolicy = {
  version: 'city-sponsorship-v1',
  // Larger settlements receive more storefronts at generation.
  businessCounts: {
    hometownOnly: [2, 4],
    moonLevel: [4, 8],
    lowerLevel: [8, 16],
    topLevel: [16, 30],
  } satisfies Record<CityTier, readonly [number, number]>,
  // Limit all deals for a club to this share of base funding.
  clubCap: 0.05,
  // Limit all deals from a business in one year to its size budget.
  annualBudget: { small: 10, medium: 30, large: 75 } satisfies Record<BusinessSize, number>,
  // Draw each automatic offer within this share of base funding.
  dealShare: [0.01, 0.03],
  // A closure takes priority over a relocation in the same year.
  closureChance: 0.05,
  relocationChance: 0.05,
  // Allow at most one new business per city per year.
  openingChance: 0.1,
  // Render the largest storefronts first on the street.
  streetLimit: 8,
} as const;
