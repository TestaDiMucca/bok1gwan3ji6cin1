import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { onLand, mapWidth, mapHeight } from '#helpers/world-map';
import { cityRegion, defaultLocaleWeights } from '#data/generation/city-regions';
import { generationLocales } from '#models/generation-locales';
import { regionIds } from '#models/world-enrichment';
import { initializeWorldCities } from './seeding.ts';
import { readCities, readCity } from './repository.ts';
import { saveEnrichedCity } from './editor.ts';
import { deleteCity } from '#server/application/management/world/world';

it('seeds a repeatable population-ranked world with host cities, towns and regional locale weights', () => {
  using first = openLeagueDatabase();
  using second = openLeagueDatabase();
  initializeWorldCities(first, 71);
  initializeWorldCities(second, 71);
  const cities = readCities(first);
  expect(readCities(second)).toEqual(cities);
  expect(cities.filter(({ hostTier }) => hostTier === 'topLevel').length).toBeGreaterThanOrEqual(6);
  expect(cities.filter(({ hostTier }) => hostTier === 'topLevel').length).toBeLessThanOrEqual(10);
  expect(cities.filter(({ hostTier }) => hostTier !== 'topLevel')).toHaveLength(30);
  expect(new Set(cities.map(({ region }) => region))).toEqual(new Set(regionIds));
  expect(
    cities.every(({ x, y, scene }) => onLand(x, y) && scene.length >= 1 && scene.length <= 6),
  ).toBe(true);
  expect(cities.filter((city) => city.tier === 'lowerLevel').length).toBeGreaterThan(
    cities.filter((city) => city.tier === 'topLevel').length,
  );
  expect(
    cities.every((city) =>
      city.tier === 'topLevel' || city.tier === 'lowerLevel'
        ? city.scene.length % 2 === 0
        : city.scene.length <= 3,
    ),
  ).toBe(true);
  const mixed = cities.filter(({ mixed }) => mixed);
  expect(mixed).toHaveLength(Math.ceil(cities.length * 0.05));
  for (const city of mixed) {
    expect(Object.keys(city.localeWeights.weights)).toHaveLength(generationLocales.length);
    expect(Object.values(city.localeWeights.weights).every((weight) => weight > 0)).toBe(true);
  }
  initializeWorldCities(first, 71);
  expect(readCities(first)).toEqual(cities);
});
it('covers land with one region and preserves explicit locale weights through population changes', () => {
  for (let x = 0; x < mapWidth; x += 8)
    for (let y = 0; y < mapHeight; y += 8)
      if (onLand(x, y)) expect(regionIds).toContain(cityRegion(x, y));
  expect(() => cityRegion(0, 0)).toThrow('land');
  using db = openLeagueDatabase();
  initializeWorldCities(db, 18);
  const city = readCities(db).find(({ hostTier }) => hostTier === 'hometownOnly')!;
  const weights = Object.fromEntries(
    generationLocales.map((locale) => [locale, locale === 'fi' ? 1 : 0]),
  );
  const saved = saveEnrichedCity(db, city.id, {
    ...city,
    population: 9000000,
    hostOverride: 'hometownOnly',
    localeInherited: false,
    localeWeights: { version: 1, weights },
  });
  expect(saved).toMatchObject({
    mixed: true,
    hostTier: 'hometownOnly',
    tier: 'topLevel',
    localeInherited: false,
  });
  expect(saved.localeWeights.weights).toEqual(weights);
  expect(() => saveEnrichedCity(db, city.id, { ...saved, population: 0 })).toThrow('Population');
  expect(() =>
    saveEnrichedCity(db, city.id, {
      ...saved,
      localeWeights: { version: 1, weights: { ...weights, fi: -1 } },
    }),
  ).toThrow('nonnegative');
  expect(() =>
    saveEnrichedCity(db, city.id, { ...saved, scene: [{ id: 'missing', weight: 1 }] }),
  ).toThrow('known scene');
  expect(readCity(db, city.id)).toEqual(saved);
});
it('does not regenerate cities in an established world when the map is later emptied', () => {
  using db = openLeagueDatabase();
  saveEnrichedCity(db, undefined, { name: 'Existing', timeZone: 'UTC', x: 200, y: 180 });
  initializeWorldCities(db, 81);
  expect(readCities(db)).toHaveLength(1);
  db.exec('DELETE FROM world_cities');
  initializeWorldCities(db, 81);
  expect(readCities(db)).toEqual([]);
  expect(
    Object.values(defaultLocaleWeights('northWest').weights).reduce((a, b) => a + b, 0),
  ).toBeCloseTo(1);
});

it('keeps user cities and generates only enough cities to meet each minimum', () => {
  using db = openLeagueDatabase();
  const custom = [
    { name: 'Capital', x: 200, y: 180, tier: 'topLevel' as const },
    { name: 'Village', x: 210, y: 180, tier: 'moonLevel' as const },
  ];
  initializeWorldCities(db, 81, custom);
  const cities = readCities(db);
  expect(cities).toHaveLength(36);
  expect(cities.filter((city) => city.tier === 'topLevel')).toHaveLength(6);
  expect(cities.filter((city) => city.tier !== 'topLevel')).toHaveLength(30);
  expect(cities).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'Capital', x: 200, y: 180, tier: 'topLevel' }),
      expect.objectContaining({ name: 'Village', x: 210, y: 180, tier: 'moonLevel' }),
    ]),
  );
  initializeWorldCities(db, 81, custom);
  expect(readCities(db)).toEqual(cities);
});

it('keeps selected cities without automatically filling the world with settlements', () => {
  using db = openLeagueDatabase();
  const custom = [{ name: 'Only City', x: 200, y: 180, tier: 'topLevel' as const }];
  initializeWorldCities(db, 81, custom, false);
  expect(readCities(db)).toMatchObject([
    expect.objectContaining({ name: 'Only City', x: 200, y: 180 }),
  ]);
  expect(readCities(db)).toHaveLength(1);
});

it('recomputes the largest-five-percent locale mix after a city is deleted', () => {
  using db = openLeagueDatabase();
  initializeWorldCities(db, 71);
  const largest = readCities(db).sort((a, b) => b.population - a.population)[0]!;
  deleteCity(db, largest.id, largest.revision);
  const cities = readCities(db).sort(
    (a, b) => b.population - a.population || a.id.localeCompare(b.id),
  );
  const count = Math.ceil(cities.length * 0.05);
  expect(cities.filter(({ mixed }) => mixed).map(({ id }) => id)).toEqual(
    cities.slice(0, count).map(({ id }) => id),
  );
  expect(
    cities
      .slice(0, count)
      .every(({ localeWeights }) =>
        Object.values(localeWeights.weights).every((weight) => weight > 0),
      ),
  ).toBe(true);
});

it('persists skyline layers, preserves omitted artwork, rejects invalid layers, and restores automatic artwork', () => {
  using db = openLeagueDatabase();
  initializeWorldCities(db, 71);
  const original = readCities(db)[0]!;
  expect(original.skyline).toBeNull();
  const skyline = { back: 'mountains', mid: 'forest', front: 'village' } as const;
  const custom = saveEnrichedCity(db, original.id, { ...original, skyline });
  expect(readCity(db, original.id)?.skyline).toEqual(skyline);
  const { skyline: omitted, ...otherFields } = custom;
  expect(omitted).toEqual(skyline);
  const renamed = saveEnrichedCity(db, custom.id, { ...otherFields, name: 'New Name' });
  expect(renamed.skyline).toEqual(skyline);
  expect(() =>
    saveEnrichedCity(db, custom.id, { ...renamed, skyline: { ...skyline, front: 'unknown' } }),
  ).toThrow('supported skyline');
  expect(readCity(db, original.id)).toEqual(renamed);
  expect(saveEnrichedCity(db, custom.id, { ...renamed, skyline: null }).skyline).toBeNull();
});
