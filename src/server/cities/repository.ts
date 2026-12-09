import type { DatabaseSync } from 'node:sqlite';
import type { WorldCity, RegionId, CityTier } from '#models/world-enrichment';
import { populationTier, defaultLocaleWeights } from '#data/generation/city-regions';
export const citySelect =
  'SELECT id,name,x,y,revision,population,region,host_override AS hostOverride,locale_weights AS localeWeights,locale_inherited AS localeInherited,mixed,scene,skyline FROM world_cities';
function cityRow(row: Record<string, unknown>): WorldCity {
  const region = row.region as RegionId;
  const tier = populationTier(Number(row.population));
  const payload = JSON.parse(String(row.localeWeights));
  return {
    ...row,
    id: String(row.id),
    name: String(row.name),
    x: Number(row.x),
    y: Number(row.y),
    revision: Number(row.revision),
    population: Number(row.population),
    region,
    tier,
    hostOverride: row.hostOverride as CityTier | null,
    hostTier: (row.hostOverride ?? tier) as CityTier,
    localeInherited: Boolean(row.localeInherited),
    mixed: Boolean(row.mixed),
    localeWeights: Object.keys(payload.weights).length
      ? payload
      : defaultLocaleWeights(region, Boolean(row.mixed)),
    scene: JSON.parse(String(row.scene)),
    skyline: row.skyline ? JSON.parse(String(row.skyline)) : null,
  };
}
export function readCities(db: DatabaseSync): WorldCity[] {
  return db.prepare(`${citySelect} ORDER BY name,id`).all().map(cityRow);
}
export function readCity(db: DatabaseSync, id: string): WorldCity | undefined {
  const row = db.prepare(`${citySelect} WHERE id=?`).get(id);
  return row && cityRow(row);
}
export function refreshMixedCities(db: DatabaseSync) {
  const cities = readCities(db).sort(
    (a, b) => b.population - a.population || a.id.localeCompare(b.id),
  );
  const top = new Set(cities.slice(0, Math.ceil(cities.length * 0.05)).map(({ id }) => id));
  for (const city of cities) {
    const mixed = top.has(city.id);
    if (mixed === city.mixed) continue;
    db.prepare(
      'UPDATE world_cities SET mixed=?,locale_weights=?,revision=revision+1 WHERE id=?',
    ).run(
      Number(mixed),
      JSON.stringify(
        city.localeInherited ? defaultLocaleWeights(city.region, mixed) : city.localeWeights,
      ),
      city.id,
    );
  }
}
