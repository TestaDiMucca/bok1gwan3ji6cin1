import { expect, it } from 'vitest';
import { landscapeVariants } from '#data/generation/city-landscapes';
import { cityTiers, landscapeKinds } from '#models/world-enrichment';
import { automaticSkyline } from '../city-skyline.tsx';

it('can generate every variant for each landscape family, deterministically', () => {
  const seen = new Set<string>();
  for (const tier of cityTiers) {
    for (let index = 0; index < 2000; index++) {
      const id = `city-${index}`;
      const skyline = automaticSkyline(id, tier);
      expect(skyline).toEqual(automaticSkyline(id, tier));
      Object.values(skyline).forEach((kind) => seen.add(kind));
    }
  }
  expect(Object.values(landscapeVariants).flat().sort()).toEqual([...landscapeKinds].sort());
  expect([...seen].sort()).toEqual([...landscapeKinds].sort());
});
