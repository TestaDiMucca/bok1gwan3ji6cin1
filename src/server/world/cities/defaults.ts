import { randomFor } from '#helpers/generation/selection';
import {
  regionForCoordinates,
  regionAtPoint,
  defaultLocaleWeights,
  populationTier,
} from '#data/generation/city-regions';
import { interestPool } from '#data/generation/interests';
import { sampleWeighted } from '#helpers/generation/weighted-pool';
import type { WorldRegion } from '#models/world-enrichment';
export function cityDefaults(
  id: string,
  x: number,
  y: number,
  population = 100000,
  regions?: readonly WorldRegion[],
) {
  const region = regions ? regionAtPoint(x, y, regions) : regionForCoordinates(x, y);
  const random = randomFor(91241, `${id}/scene`);
  const count = 1 + Math.floor(random() * 3);
  const scene = sampleWeighted(
    interestPool,
    count *
      (populationTier(population) === 'topLevel' || populationTier(population) === 'lowerLevel'
        ? 2
        : 1),
    random,
  ).map(({ id }) => ({ id, weight: 1 + Math.floor(random() * 3) }));
  return {
    population,
    region,
    tier: populationTier(population),
    hostOverride: null,
    scene,
    localeWeights: defaultLocaleWeights(region),
    localeInherited: true,
    mixed: false,
    skyline: null,
  };
}
