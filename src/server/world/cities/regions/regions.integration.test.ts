import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeWorldCities } from '#server/world/cities/seeding';
import { readCities, readCity } from '#server/world/cities/repository';
import { saveEnrichedCity } from '#server/world/cities/editor';
import { generationLocales } from '#models/generation-locales';
import { defaultLocaleWeights } from '#data/generation/city-regions';
import { readRegions, saveRegion } from './regions.ts';

it('updates inherited cities, keeps custom demographics, and applies defaults to new cities', () => {
  using db = openLeagueDatabase();
  initializeWorldCities(db, 71);
  const region = readRegions(db).find((item) => item.id === 'northWest')!;
  const cities = readCities(db).filter((city) => city.region === region.id);
  const custom = saveEnrichedCity(db, cities[0].id, { ...cities[0], localeInherited: false });
  const inherited = cities.find((city) => city.id !== custom.id && !city.mixed)!;
  const weights = Object.fromEntries(
    generationLocales.map((locale) => [locale, Number(locale === 'ja')]),
  );
  const saved = saveRegion(db, region.id, {
    name: 'Northern Coast',
    revision: 0,
    localeWeights: { version: 1, weights },
  });
  expect(saved).toMatchObject({ name: 'Northern Coast', revision: 1 });
  expect(readCity(db, inherited.id)).toMatchObject({
    regionName: 'Northern Coast',
    localeWeights: { weights },
  });
  expect(readCity(db, custom.id)?.localeWeights).toEqual(custom.localeWeights);
  const city = saveEnrichedCity(db, undefined, {
    name: 'New Place',
    x: inherited.x,
    y: inherited.y,
  });
  expect(city.localeWeights.weights).toEqual(weights);
  expect(() => saveRegion(db, region.id, { ...saved, revision: 0 })).toThrow();
  expect(() =>
    saveRegion(db, region.id, {
      ...saved,
      localeWeights: {
        version: 1,
        weights: Object.fromEntries(generationLocales.map((id) => [id, 0])),
      },
    }),
  ).toThrow('positive weight');
  expect(readRegions(db).find((item) => item.id === region.id)).toEqual(saved);
});

it('uses edited defaults when settlements are first generated', () => {
  using db = openLeagueDatabase();
  const weights = Object.fromEntries(
    generationLocales.map((locale) => [locale, Number(locale === 'ja')]),
  );
  saveRegion(db, 'northWest', {
    name: 'Northern Coast',
    revision: 0,
    localeWeights: { version: 1, weights },
  });
  initializeWorldCities(db, 71);
  const cities = readCities(db).filter((city) => city.region === 'northWest');
  expect(cities.length).toBeGreaterThan(0);
  expect(
    cities.filter((city) => !city.mixed).every((city) => city.localeWeights.weights.ja === 1),
  ).toBe(true);
  expect(
    cities.filter((city) => city.mixed).every((city) => city.localeWeights.weights.ja > 0.25),
  ).toBe(true);
});

it('fills added locales from defaults when reading older saved region and city weights', () => {
  using db = openLeagueDatabase();
  initializeWorldCities(db, 71);
  const region = readRegions(db).find((item) => item.id === 'northWest')!;
  saveRegion(db, region.id, {
    name: region.name,
    revision: region.revision,
    localeWeights: region.localeWeights,
  });
  db.prepare('UPDATE world_regions SET locale_weights=? WHERE id=?').run(
    JSON.stringify({ version: 1, weights: { fi: 1 } }),
    region.id,
  );
  const restoredRegion = readRegions(db).find((item) => item.id === region.id)!;
  expect(restoredRegion.localeWeights.weights.ru).toBe(region.localeWeights.weights.ru);

  const city = readCities(db).find((item) => item.region === region.id)!;
  db.prepare('UPDATE world_cities SET locale_weights=? WHERE id=?').run(
    JSON.stringify({ version: 1, weights: { fi: 1 } }),
    city.id,
  );
  const restoredCity = readCity(db, city.id)!;
  expect(restoredCity.localeWeights.weights.ru).toBe(
    defaultLocaleWeights(city.region, city.mixed, restoredRegion.localeWeights).weights.ru,
  );
});
