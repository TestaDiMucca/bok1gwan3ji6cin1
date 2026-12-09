import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import { sampleWeighted } from '#helpers/generation/weighted-pool';

export function hometownPool(db: DatabaseSync) {
  return db
    .prepare('SELECT id,population AS weight FROM world_cities ORDER BY id')
    .all() as unknown as { id: string; weight: number }[];
}
export function fillHometown(
  profile: Record<string, unknown>,
  id: string,
  cities: ReturnType<typeof hometownPool>,
): boolean {
  const birthplace = profile.birthplace as import('#models/birthplace').Birthplace | undefined;
  if (birthplace?.kind === 'abroad') return false;
  if (typeof profile.hometown === 'string' && profile.hometown.trim()) return false;
  if (birthplace?.kind === 'city') {
    profile.hometown = birthplace.cityId;
    return true;
  }
  const city = sampleWeighted(cities, 1, randomFor(91241, `${id}/hometown`))[0];
  if (!city) return false;
  profile.hometown = city.id;
  profile.birthplace = { kind: 'city', cityId: city.id };
  return true;
}
