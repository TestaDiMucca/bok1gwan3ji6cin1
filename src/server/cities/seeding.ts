import { readWorldMap } from '#server/worlds/world-map';
import type { MapPolygon } from '#models/world-map';
import type { DatabaseSync } from 'node:sqlite';
import { randomFor, pick } from '#helpers/generation/selection';
import { pointOnLand } from '#helpers/world-map';
import { regionIds, type RegionId } from '#models/world-enrichment';
import { cityGeneration, regionForCoordinates } from '#data/generation/city-regions';
import { settlementNames } from '#data/generation/settlement-names';
import { inTransaction } from '#server/storage/database';
import { syncInterests } from '#server/players/interests';
import { cityDefaults } from './defaults.ts';
import { refreshMixedCities } from './repository.ts';
function settlementPoint(
  seed: number,
  id: string,
  region: RegionId,
  others: readonly { x: number; y: number }[],
  polygons?: readonly MapPolygon[],
) {
  const random = randomFor(seed, `${id}/coordinates`);
  for (let attempt = 0; attempt < (polygons ? 8 : 2048); attempt++) {
    const point = pointOnLand(random, polygons);
    if (
      (polygons || regionForCoordinates(point.x, point.y) === region) &&
      others.every(({ x, y }) => Math.hypot(point.x - x, point.y - y) > 12)
    )
      return point;
  }
  if (polygons) return pointOnLand(random, polygons);
  throw new Error('Could not place a settlement in its region.');
}
export function initializeWorldCities(db: DatabaseSync, worldSeed: number) {
  const seed = () => {
    syncInterests(db);
    if (
      db.prepare('SELECT cities_initialized FROM world_generation').get()?.cities_initialized === 1
    )
      return;
    if (
      !db.prepare('SELECT 1 FROM world_cities LIMIT 1').get() &&
      !db.prepare('SELECT 1 FROM teams LIMIT 1').get()
    )
      seedSettlements(db, worldSeed);
    db.exec('UPDATE world_generation SET cities_initialized=1 WHERE id=1');
  };
  if (db.isTransaction) seed();
  else inTransaction(db, seed);
}
function seedSettlements(db: DatabaseSync, seed: number) {
  const count =
    cityGeneration.hostMinimum +
    Math.floor(
      randomFor(seed, 'settlement-count')() *
        (cityGeneration.hostMaximum - cityGeneration.hostMinimum + 1),
    );
  const placed: { x: number; y: number }[] = [];
  const names = new Set<string>();
  const polygons = readWorldMap(db)?.land;
  for (let index = 0; index < count + cityGeneration.townCount; index++) {
    const id = `settlement-${seed}-${index + 1}`;
    const random = randomFor(seed, `${id}/profile`);
    const targetRegion = regionIds[index % regionIds.length];
    const point = settlementPoint(seed, id, targetRegion, placed, polygons);
    const region = regionForCoordinates(point.x, point.y);
    placed.push(point);
    const population =
      index < count
        ? Math.floor(250000 * Math.exp(random() * Math.log(32)))
        : 1000 + Math.floor(random() ** 2 * 78999);
    let name = `${pick(settlementNames.starts, random)}${pick(settlementNames.ends, random)}`;
    if (names.has(name)) name += ` ${index + 1}`;
    names.add(name);
    const value = cityDefaults(id, point.x, point.y, population);
    db.prepare(
      'INSERT INTO world_cities(id,name,x,y,population,region,locale_weights,scene) VALUES(?,?,?,?,?,?,?,?)',
    ).run(
      id,
      name,
      point.x,
      point.y,
      population,
      region,
      JSON.stringify(value.localeWeights),
      JSON.stringify(value.scene),
    );
  }
  refreshMixedCities(db);
}
