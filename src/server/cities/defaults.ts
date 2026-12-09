import { randomFor } from '#helpers/generation/selection';
import {
  regionForCoordinates,
  defaultLocaleWeights,
  populationTier,
} from '#data/generation/city-regions';
import { interestPool } from '#data/generation/interests';
import { sampleWeighted } from '#helpers/generation/weighted-pool';
export function cityDefaults(id: string, x: number, y: number, population = 250000) {
  const region = regionForCoordinates(x, y);
  const random = randomFor(91241, `${id}/scene`);
  const scene = sampleWeighted(interestPool, 1 + Math.floor(random() * 3), random).map(
    ({ id }) => ({ id, weight: 1 + Math.floor(random() * 3) }),
  );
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
