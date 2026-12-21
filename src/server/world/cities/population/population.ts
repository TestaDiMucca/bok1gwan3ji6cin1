import { cityGeneration, populationTier } from '#data/generation/city-regions';
import { randomFor, randomInteger } from '#helpers/generation/selection';
import type { CityTier } from '#models/world-enrichment';

const limits: Record<CityTier, readonly [number, number]> = {
  hometownOnly: [1, cityGeneration.moonPopulation - 1],
  moonLevel: [cityGeneration.moonPopulation, cityGeneration.lowerPopulation - 1],
  lowerLevel: [cityGeneration.lowerPopulation, cityGeneration.topPopulation - 1],
  topLevel: [cityGeneration.topPopulation, 1_000_000_000],
};

export function generateCityPopulation(tier: CityTier, seed: number, key: string): number {
  const random = randomFor(seed, `${key}/population`);
  const [minimum, maximum] = limits[tier];
  if (tier === 'topLevel') return Math.floor(minimum * Math.exp(random() * Math.log(32)));
  return randomInteger(random, tier === 'hometownOnly' ? 400 : minimum, maximum);
}

export function varyCityPopulation(population: number, key: string): number {
  const [minimum, maximum] = limits[populationTier(population)];
  const low = Math.max(minimum, Math.floor(population * 0.85));
  const high = Math.min(maximum, Math.ceil(population * 1.15));
  return randomInteger(randomFor(91241, `${key}/population-adjustment-v1`), low, high);
}
