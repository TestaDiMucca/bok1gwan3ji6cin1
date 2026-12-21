import { readWorldMap } from '#server/world/lifecycle/world-map';
import type { MapPolygon } from '#models/world-map';
import type { WorldDraftCity } from '#models/world';
import type { DatabaseSync } from 'node:sqlite';
import { randomFor, pick } from '#helpers/generation/selection';
import { pointOnLand } from '#helpers/world-map';
import type { RegionId } from '#models/world-enrichment';
import { cityGeneration, regionForCoordinates } from '#data/generation/city-regions';
import { settlementNames } from '#data/generation/settlement-names';
import { inTransaction } from '#server/infrastructure/storage/database';
import { syncInterests } from '#server/baseball/players/interests';
import { generateCityPopulation } from './population/population.ts';
import { cityDefaults } from './defaults.ts';
import { refreshMixedCities } from './repository.ts';
import { readRegions } from './regions/regions.ts';
function settlementPoint(
  seed: number,
  id: string,
  region: RegionId,
  others: readonly { x: number; y: number }[],
  polygons?: readonly MapPolygon[],
  worldLand?: readonly MapPolygon[],
) {
  const random = randomFor(seed, `${id}/coordinates`);
  for (let attempt = 0; attempt < (polygons ? 8 : 2048); attempt++) {
    let point: { x: number; y: number };
    try {
      point = pointOnLand(random, polygons);
    } catch (error) {
      if (!polygons) throw error;
      // A clipped region can have no whole-number point inside the map buffer.
      return pointOnLand(random, worldLand);
    }
    if (
      (polygons || regionForCoordinates(point.x, point.y) === region) &&
      others.every(({ x, y }) => Math.hypot(point.x - x, point.y - y) > 12)
    )
      return point;
  }
  if (polygons) return pointOnLand(random, polygons);
  throw new Error('Could not place a settlement in its region.');
}
export function initializeWorldCities(
  db: DatabaseSync,
  worldSeed: number,
  custom?: readonly WorldDraftCity[],
  generateAdditionalCities = true,
) {
  const seed = () => {
    syncInterests(db);
    if (
      db.prepare('SELECT cities_initialized FROM world_generation').get()?.cities_initialized === 1
    )
      return;
    if (custom?.length) {
      seedDraftCities(db, worldSeed, custom);
      if (generateAdditionalCities) seedSettlements(db, worldSeed, custom);
    } else if (
      generateAdditionalCities &&
      !db.prepare('SELECT 1 FROM world_cities LIMIT 1').get() &&
      !db.prepare('SELECT 1 FROM teams LIMIT 1').get()
    )
      seedSettlements(db, worldSeed);
    db.exec('UPDATE world_generation SET cities_initialized=1 WHERE id=1');
  };
  if (db.isTransaction) seed();
  else inTransaction(db, seed);
}
function seedDraftCities(db: DatabaseSync, seed: number, cities: readonly WorldDraftCity[]) {
  const regions = readRegions(db);
  const insert = db.prepare(
    'INSERT INTO world_cities(id,name,x,y,population,region,locale_weights,scene) VALUES(?,?,?,?,?,?,?,?)',
  );
  cities.forEach((city, index) => {
    const id = `custom-city-${index + 1}`;
    const value = cityDefaults(
      id,
      city.x,
      city.y,
      generateCityPopulation(city.tier, seed, id),
      regions,
    );
    insert.run(
      id,
      city.name,
      city.x,
      city.y,
      value.population,
      value.region,
      JSON.stringify(regions.find((region) => region.id === value.region)!.localeWeights),
      JSON.stringify(value.scene),
    );
  });
}
function seedSettlements(db: DatabaseSync, seed: number, custom: readonly WorldDraftCity[] = []) {
  const count =
    cityGeneration.hostMinimum +
    Math.floor(
      randomFor(seed, 'settlement-count')() *
        (cityGeneration.hostMaximum - cityGeneration.hostMinimum + 1),
    );
  const hostCount = custom.length
    ? Math.max(
        0,
        cityGeneration.hostMinimum - custom.filter((city) => city.tier === 'topLevel').length,
      )
    : count;
  const townCount = Math.max(
    0,
    cityGeneration.townCount - custom.filter((city) => city.tier !== 'topLevel').length,
  );
  const placed: { x: number; y: number }[] = [...custom];
  const names = new Set(custom.map((city) => city.name.toLocaleLowerCase('en')));
  const polygons = readWorldMap(db)?.land;
  const regions = readRegions(db);
  for (let index = 0; index < hostCount + townCount; index++) {
    const id = `settlement-${seed}-${index + 1}`;
    const random = randomFor(seed, `${id}/profile`);
    const targetRegion = regions[index % regions.length];
    const point = settlementPoint(
      seed,
      id,
      targetRegion.id,
      placed,
      targetRegion.polygons ?? polygons,
      polygons,
    );
    placed.push(point);
    const population =
      index < hostCount
        ? Math.floor(100000 * Math.exp(random() * Math.log(32)))
        : 400 + Math.floor(random() * 99600);
    let name = `${pick(settlementNames.starts, random)}${pick(settlementNames.ends, random)}`;
    while (names.has(name.toLocaleLowerCase('en'))) name += ` ${index + 1}`;
    names.add(name.toLocaleLowerCase('en'));
    const value = cityDefaults(id, point.x, point.y, population, regions);
    const region = value.region;
    db.prepare(
      'INSERT INTO world_cities(id,name,x,y,population,region,locale_weights,scene) VALUES(?,?,?,?,?,?,?,?)',
    ).run(
      id,
      name,
      point.x,
      point.y,
      population,
      region,
      JSON.stringify(regions.find((item) => item.id === region)!.localeWeights),
      JSON.stringify(value.scene),
    );
  }
  refreshMixedCities(db);
}
