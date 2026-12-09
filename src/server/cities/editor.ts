import { readWorldMap } from '#server/worlds/world-map';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { onLand } from '#helpers/world-map';
import { generationLocales, type GenerationLocale } from '#models/generation-locales';
import {
  cityTiers,
  landscapeKinds,
  type CityLandscape,
  type LocaleWeights,
  type WeightedInterest,
  type CityTier,
} from '#models/world-enrichment';
import { regionForCoordinates, defaultLocaleWeights } from '#data/generation/city-regions';
import { conflict, invalid, object, validateText } from '#server/management/errors';
import { inTransaction } from '#server/storage/database';
import { cityDefaults } from './defaults.ts';
import { readCity, refreshMixedCities } from './repository.ts';

export function validateLocaleWeights(input: unknown, defaults: LocaleWeights): LocaleWeights {
  const row = object(input);
  const weights = object(row.weights);
  if (
    row.version !== 1 ||
    Object.keys(weights).some((key) => !generationLocales.includes(key as GenerationLocale))
  )
    invalid('Choose supported city locales.');
  const result = Object.fromEntries(
    generationLocales.map((id) => {
      const weight = weights[id] ?? defaults.weights[id];
      if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0)
        invalid('Locale weights must be finite and nonnegative.');
      return [id, weight];
    }),
  ) as Record<GenerationLocale, number>;
  if (!Object.values(result).some((weight) => weight > 0))
    invalid('Give at least one locale a positive weight.');
  return { version: 1, weights: result };
}
export function validateScene(db: DatabaseSync, input: unknown): WeightedInterest[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 3)
    invalid('Choose one to three scene interests.');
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
  const population = input ?? previous ?? 250000;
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
function cityInput(db: DatabaseSync, id: string, input: unknown) {
  const row = object(input);
  const previous = readCity(db, id);
  if (
    typeof row.x !== 'number' ||
    typeof row.y !== 'number' ||
    !onLand(row.x, row.y, readWorldMap(db)?.land)
  )
    invalid('Choose a location on land.');
  const population = validPopulation(row.population, previous?.population);
  const defaults = previous ?? cityDefaults(id, row.x, row.y, population);
  const region = regionForCoordinates(row.x, row.y);
  const hostOverride = validOverride(row.hostOverride, defaults.hostOverride);
  const inherited = row.localeInherited ?? defaults.localeInherited;
  if (typeof inherited !== 'boolean') invalid('Specify whether locale weights are inherited.');
  const localeWeights = inherited
    ? defaultLocaleWeights(region, defaults.mixed)
    : validateLocaleWeights(
        row.localeWeights ?? defaults.localeWeights,
        defaultLocaleWeights(region),
      );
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
      db.prepare('UPDATE teams SET location=?,revision=revision+1 WHERE city_id=?').run(
        value.name,
        key,
      );
    }
    refreshMixedCities(db);
    return readCity(db, key)!;
  });
}
export function initializeCity(db: DatabaseSync, id: string, x: number, y: number) {
  const value = cityDefaults(id, x, y);
  db.prepare('UPDATE world_cities SET region=?,locale_weights=?,scene=? WHERE id=?').run(
    value.region,
    JSON.stringify(value.localeWeights),
    JSON.stringify(value.scene),
    id,
  );
  refreshMixedCities(db);
}
