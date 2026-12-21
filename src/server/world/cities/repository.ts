import type { DatabaseSync } from 'node:sqlite';
import type { WorldCity, WorldRegion, RegionId, CityTier } from '#models/world-enrichment';
import { populationTier, defaultLocaleWeights } from '#data/generation/city-regions';
import { readRegions, validateLocaleWeights } from './regions/regions.ts';
export const citySelect =
  'SELECT id,name,x,y,revision,population,region,host_override AS hostOverride,locale_weights AS localeWeights,locale_inherited AS localeInherited,mixed,scene,skyline FROM world_cities';
function cityRow(row: Record<string, unknown>, regions: readonly WorldRegion[]): WorldCity {
  const region = row.region as RegionId;
  const settings = regions.find((item) => item.id === region)!;
  const tier = populationTier(Number(row.population));
  const payload = JSON.parse(String(row.localeWeights));
  const defaults = defaultLocaleWeights(region, Boolean(row.mixed), settings.localeWeights);
  return {
    ...row,
    id: String(row.id),
    name: String(row.name),
    x: Number(row.x),
    y: Number(row.y),
    revision: Number(row.revision),
    population: Number(row.population),
    region,
    regionName: settings.name,
    tier,
    hostOverride: row.hostOverride as CityTier | null,
    hostTier: (row.hostOverride ?? tier) as CityTier,
    localeInherited: Boolean(row.localeInherited),
    mixed: Boolean(row.mixed),
    localeWeights: Object.keys(payload.weights).length
      ? validateLocaleWeights(payload, defaults)
      : defaults,
    scene: JSON.parse(String(row.scene)),
    skyline: row.skyline ? JSON.parse(String(row.skyline)) : null,
  };
}
export function readCities(db: DatabaseSync): WorldCity[] {
  const regions = readRegions(db);
  return db
    .prepare(`${citySelect} ORDER BY name,id`)
    .all()
    .map((row) => cityRow(row, regions));
}
export function readCity(db: DatabaseSync, id: string): WorldCity | undefined {
  const row = db.prepare(`${citySelect} WHERE id=?`).get(id);
  return row && cityRow(row, readRegions(db));
}
export function refreshMixedCities(db: DatabaseSync) {
  const cities = readCities(db).sort(
    (a, b) => b.population - a.population || a.id.localeCompare(b.id),
  );
  const top = new Set(cities.slice(0, Math.ceil(cities.length * 0.05)).map(({ id }) => id));
  const regions = readRegions(db);
  for (const city of cities) {
    const mixed = top.has(city.id);
    if (mixed === city.mixed) continue;
    db.prepare(
      'UPDATE world_cities SET mixed=?,locale_weights=?,revision=revision+1 WHERE id=?',
    ).run(
      Number(mixed),
      JSON.stringify(
        city.localeInherited
          ? defaultLocaleWeights(
              city.region,
              mixed,
              regions.find((region) => region.id === city.region)!.localeWeights,
            )
          : city.localeWeights,
      ),
      city.id,
    );
  }
}
