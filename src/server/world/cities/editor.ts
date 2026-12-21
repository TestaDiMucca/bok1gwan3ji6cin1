import { refreshRailNetwork } from '#server/world/rail/repository';
import { ensureCityBusinesses } from '#server/world/city-economy/businesses';
import { rebaseCityBudget } from '#server/baseball/offseason/finance/city-budget';
import type { LeagueClass } from '#models/league/classification';
import { readWorldMap } from '#server/world/lifecycle/world-map';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { onLand } from '#helpers/world-map';
import {
  cityTiers,
  landscapeKinds,
  type CityLandscape,
  type WeightedInterest,
  type CityTier,
} from '#models/world-enrichment';
import { regionAtPoint, defaultLocaleWeights, populationTier } from '#data/generation/city-regions';
import { conflict, invalid, object, validateText } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { generateCityPopulation } from './population/population.ts';
import { cityDefaults } from './defaults.ts';
import { readCity, refreshMixedCities } from './repository.ts';
import { readRegions, validateLocaleWeights } from './regions/regions.ts';

export function validateScene(db: DatabaseSync, input: unknown): WeightedInterest[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 6)
    invalid('Choose one to six scene interests.');
  const exists = db.prepare('SELECT 1 FROM world_interests WHERE id=?');
  const scene = input.map((value) => {
    const row = object(value);
    if (
      typeof row.id !== 'string' ||
      !exists.get(row.id) ||
      typeof row.weight !== 'number' ||
      !Number.isFinite(row.weight) ||
      row.weight <= 0
    )
      invalid('Choose known scene interests with positive weights.');
    return { id: row.id, weight: row.weight };
  });
  if (new Set(scene.map(({ id }) => id)).size !== scene.length)
    invalid('Keep scene interests distinct.');
  return scene;
}
function validateSkyline(input: unknown): CityLandscape | null {
  if (input === null) return null;
  const row = object(input);
  const result = {} as Record<keyof CityLandscape, CityLandscape['back']>;
  for (const key of ['back', 'mid', 'front'] as const) {
    if (!landscapeKinds.includes(row[key] as CityLandscape['back']))
      invalid('Choose a supported skyline layer.');
    result[key] = row[key] as CityLandscape['back'];
  }
  return result;
}
function validPopulation(input: unknown, previous?: number): number {
  const population = input ?? previous ?? 100000;
  if (
    typeof population !== 'number' ||
    !Number.isSafeInteger(population) ||
    population < 1 ||
    population > 1000000000
  )
    invalid('Population must be a whole number between 1 and 1,000,000,000.');
  return population;
}
function validOverride(input: unknown, previous: CityTier | null): CityTier | null {
  const value = input === undefined ? previous : input;
  if (value === null) return null;
  if (typeof value !== 'string' || !cityTiers.includes(value as CityTier))
    invalid('Choose a valid host eligibility override.');
  return value as CityTier;
}
function cityPopulation(
  row: Record<string, unknown>,
  previous: ReturnType<typeof readCity>,
  id: string,
) {
  if (row.tier === undefined || row.population !== undefined)
    return validPopulation(row.population, previous?.population);
  if (typeof row.tier !== 'string' || !cityTiers.includes(row.tier as CityTier))
    invalid('Choose a valid city rank.');
  if (previous && populationTier(previous.population) === row.tier) return previous.population;
  return generateCityPopulation(row.tier as CityTier, 91241, id);
}
function cityInput(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  const previous = readCity(db, id);
  if (
    typeof row.x !== 'number' ||
    typeof row.y !== 'number' ||
    !onLand(row.x, row.y, readWorldMap(db)?.land)
  )
    invalid('Choose a location on land.');
  const population = cityPopulation(row, previous, id);
  const regions = readRegions(db);
  const defaults = previous ?? cityDefaults(id, row.x, row.y, population, regions);
  const region = regionAtPoint(row.x, row.y, regions);
  const regionalWeights = regions.find((item) => item.id === region)!.localeWeights;
  const hostOverride = validOverride(row.hostOverride, defaults.hostOverride);
  const inherited = row.localeInherited ?? defaults.localeInherited;
  if (typeof inherited !== 'boolean') invalid('Specify whether locale weights are inherited.');
  const localeWeights = inherited
    ? defaultLocaleWeights(region, defaults.mixed, regionalWeights)
    : validateLocaleWeights(row.localeWeights ?? defaults.localeWeights, regionalWeights);
  return {
    name: validateText(row.name, 'city name'),
    x: row.x,
    y: row.y,
    population,
    region,
    hostOverride: hostOverride as CityTier | null,
    localeWeights,
    localeInherited: inherited,
    scene: row.scene === undefined ? defaults.scene : validateScene(db, row.scene),
    skyline: row.skyline === undefined ? defaults.skyline : validateSkyline(row.skyline),
    revision: Number(row.revision),
  };
}
export function saveEnrichedCity(db: DatabaseSync, id: string | undefined, input: unknown) {
  return inTransaction(db, () => {
    const key = id ?? randomUUID();
    const before = id ? readCity(db, id) : undefined;
    const value = cityInput(db, key, input);
    const args = [
      value.name,
      value.x,
      value.y,
      value.population,
      value.region,
      value.hostOverride,
      JSON.stringify(value.localeWeights),
      Number(value.localeInherited),
      JSON.stringify(value.scene),
      value.skyline ? JSON.stringify(value.skyline) : null,
    ] as const;
    if (!id)
      db.prepare(
        'INSERT INTO world_cities(id,name,x,y,population,region,host_override,locale_weights,locale_inherited,scene,skyline) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      ).run(key, ...args);
    else {
      if (
        !db
          .prepare(
            'UPDATE world_cities SET name=?,x=?,y=?,population=?,region=?,host_override=?,locale_weights=?,locale_inherited=?,scene=?,skyline=?,revision=revision+1 WHERE id=? AND revision=?',
          )
          .run(...args, key, value.revision).changes
      )
        conflict();
      const after = readCity(db, key)!;
      if (
        before &&
        (before.population !== after.population || before.hostTier !== after.hostTier)
      ) {
        const teams = db
          .prepare(
            'SELECT t.id,l.classification FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE t.city_id=?',
          )
          .all(key);
        for (const team of teams) {
          const classification = team.classification as LeagueClass;
          rebaseCityBudget(
            db,
            String(team.id),
            { classification, city: before },
            { classification, city: after },
          );
        }
      }
      if (!before || before.name !== value.name)
        db.prepare('UPDATE teams SET location=?,revision=revision+1 WHERE city_id=?').run(
          value.name,
          key,
        );
    }
    ensureCityBusinesses(db, key);
    refreshMixedCities(db);
    refreshRailNetwork(db);
    return readCity(db, key)!;
  });
}
export function initializeCity(db: DatabaseSync, id: string, x: number, y: number) {
  const value = cityDefaults(id, x, y, 100000, readRegions(db));
  const weights = readRegions(db).find((region) => region.id === value.region)!.localeWeights;
  db.prepare('UPDATE world_cities SET region=?,locale_weights=?,scene=? WHERE id=?').run(
    value.region,
    JSON.stringify(weights),
    JSON.stringify(value.scene),
    id,
  );
  ensureCityBusinesses(db, id);
  refreshMixedCities(db);
  refreshRailNetwork(db);
}
