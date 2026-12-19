import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/storage/database';
import { initializeWorldCities } from '#server/cities/seeding';
import { readCity, readCities } from '#server/cities/repository';
import { saveEnrichedCity } from '#server/cities/editor';
import { regionAtPoint } from '#data/generation/city-regions';
import { readRegions, saveRegion } from './regions.ts';
import { reprocessRegions } from './reprocess.ts';
import { openInstallation } from '#server/worlds/installation';
import { addCatalogWorld } from '#server/worlds/catalog';
import { parseWorldMap } from '#server/worlds/world-map';
import { readFileSync } from 'node:fs';

it('generates and persists regions for a newly created SVG world', () => {
  const installation = openInstallation();
  try {
    const world = addCatalogWorld(installation.catalog, 'Map test', 123);
    const map = parseWorldMap(readFileSync('assets/samples/map/Venezia.svg', 'utf8'));
    const { database } = installation.open(world, map);
    const regions = readRegions(database);
    expect(regions.length).toBeGreaterThan(1);
    expect(regions.every((region) => region.polygons?.length)).toBe(true);
    expect(
      readCities(database).every((city) => city.region === regionAtPoint(city.x, city.y, regions)),
    ).toBe(true);
  } finally {
    installation.close();
  }
});

it('replaces legacy regions, realigns cities and preserves custom city demographics', () => {
  using db = openLeagueDatabase();
  initializeWorldCities(db, 71);
  const [first] = readCities(db);
  const custom = saveEnrichedCity(db, first.id, { ...first, localeInherited: false });
  const old = readRegions(db)[0];
  saveRegion(db, old.id, { ...old, name: 'Old region' });
  const count = readCities(db).length;
  expect(reprocessRegions(db)).toMatchObject({ cities: count });
  const regions = readRegions(db);
  expect(regions.every((region) => region.polygons?.length && region.name !== 'Old region')).toBe(
    true,
  );
  const cities = readCities(db);
  expect(cities.every((city) => city.region === regionAtPoint(city.x, city.y, regions))).toBe(true);
  expect(readCity(db, custom.id)?.localeWeights).toEqual(custom.localeWeights);
  const created = saveEnrichedCity(db, undefined, { name: 'New city', x: first.x, y: first.y });
  expect(created.region).toBe(regionAtPoint(first.x, first.y, regions));
  const region = regions[0];
  expect(saveRegion(db, region.id, { ...region, name: 'New name' }).name).toBe('New name');
  expect(() => saveRegion(db, 'region-999', region)).toThrow();
  const stale = readRegions(db)[0];
  reprocessRegions(db);
  expect(() => saveRegion(db, stale.id, stale)).toThrow();
});

it('keeps the existing regions when generation fails', () => {
  using db = openLeagueDatabase();
  initializeWorldCities(db, 71);
  const before = readRegions(db);
  db.prepare('UPDATE world_settings SET map_data=? WHERE id=1').run(
    JSON.stringify({ land: [], svg: '' }),
  );
  expect(() => reprocessRegions(db)).toThrow('no land');
  expect(readRegions(db)).toEqual(before);
});
