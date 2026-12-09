import { onLand } from '#helpers/world-map';
import type { CityTier, LocaleWeights, RegionId } from '#models/world-enrichment';
import { generationLocales, type GenerationLocale } from '#models/generation-locales';
export const cityGeneration = {
  hostMinimum: 15,
  hostMaximum: 20,
  townCount: 30,
  moonPopulation: 10000,
  lowerPopulation: 80000,
  topPopulation: 250000,
  mixedShare: 0.05,
  globalMix: 0.75,
} as const;
export const regionDefaults: Record<
  RegionId,
  { locales: Partial<Record<GenerationLocale, number>> }
> = {
  northWest: { locales: { fi: 6, de: 4, fr: 2, 'en-US': 1 } },
  southWest: {
    locales: { 'es-VE': 6, 'es-CO': 6, 'es-MX': 2, 'pt-BR': 2 },
  },
  northEast: {
    locales: { 'yue-HK': 6, 'yue-MO': 3, zh: 3, ja: 2, ko: 2 },
  },
  southEast: {
    locales: { vi: 6, 'en-IN': 4, 'en-NG': 3, it: 2, fr: 1 },
  },
  island: { locales: { 'yue-MO': 6, 'yue-HK': 3, 'pt-BR': 2, 'en-US': 1 } },
};
/** The three existing land polygons get complete, deterministic region coverage. */
export function cityRegion(x: number, y: number): RegionId {
  if (!onLand(x, y)) throw new Error('Choose a point on land.');
  return regionForCoordinates(x, y);
}
export function regionForCoordinates(x: number, y: number): RegionId {
  if (y >= 350 && x >= 375 && x <= 465) return 'island';
  if (x < 470) return y < 200 ? 'northWest' : 'southWest';
  return y < 260 ? 'northEast' : 'southEast';
}
export function populationTier(population: number): CityTier {
  return population >= cityGeneration.topPopulation
    ? 'topLevel'
    : population >= cityGeneration.lowerPopulation
      ? 'lowerLevel'
      : population >= cityGeneration.moonPopulation
        ? 'moonLevel'
        : 'hometownOnly';
}
export function defaultLocaleWeights(region: RegionId, mixed = false): LocaleWeights {
  const regional = regionDefaults[region].locales;
  const total = Object.values(regional).reduce((sum, weight) => sum + weight, 0);
  return {
    version: 1,
    weights: Object.fromEntries(
      generationLocales.map((locale) => [
        locale,
        mixed
          ? cityGeneration.globalMix / generationLocales.length +
            ((1 - cityGeneration.globalMix) * (regional[locale] ?? 0)) / total
          : (regional[locale] ?? 0) / total,
      ]),
    ) as Record<GenerationLocale, number>,
  };
}
