import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeWorldCities } from '#server/world/cities/seeding';
import { readCities } from '#server/world/cities/repository';
import { regionAtPoint } from '#data/generation/city-regions';
import { readRegions } from './regions.ts';
import { mergeRegions } from './merge.ts';
import { reprocessRegions } from './reprocess.ts';

it.each([false, true])('combines regions and moves cities (generated=%s)', (generated) => {
  using db = openLeagueDatabase();
  initializeWorldCities(db, 71);
  if (generated) reprocessRegions(db);
  const [source, destination] = readRegions(db);
  const before = readCities(db);
  const input = {
    source: source.id,
    sourceRevision: source.revision,
    destination: destination.id,
    destinationRevision: destination.revision,
  };
  expect(() => mergeRegions(db, { ...input, destinationRevision: -1 })).toThrow();
  expect(readRegions(db)).toHaveLength(generated ? readRegions(db).length : 5);
  const merged = mergeRegions(db, input);
  expect(merged.localeWeights).toEqual(destination.localeWeights);
  expect(readRegions(db).some((region) => region.id === source.id)).toBe(false);
  const after = readCities(db);
  expect(
    after
      .filter((city) => before.find((old) => old.id === city.id)?.region === source.id)
      .every((city) => city.region === destination.id),
  ).toBe(true);
  const regions = readRegions(db);
  expect(after.every((city) => regionAtPoint(city.x, city.y, regions) === city.region)).toBe(true);
  expect(() => mergeRegions(db, input)).toThrow();
});
