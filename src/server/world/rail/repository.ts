import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { populationTier } from '#data/generation/city-regions';
import { land, onLand } from '#helpers/world-map';
import type { RailMapData, RailNetwork } from '#models/world/rail';
import { inTransaction } from '#server/infrastructure/storage/database';
import { readWorldMap } from '#server/world/lifecycle/world-map';
import { generateRailNetwork, type RailCity } from './network.ts';

export function refreshRailNetwork(db: DatabaseSync) {
  // Older schema fixtures can provision cities before the rail migration.
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='world_rail'").get()) return;
  const polygons = readWorldMap(db)?.land ?? land;
  const cities: RailCity[] = db
    .prepare('SELECT id,x,y,population FROM world_cities ORDER BY id')
    .all()
    .map((city) => ({
      id: String(city.id),
      position: [Number(city.x), Number(city.y)],
      tier: populationTier(Number(city.population)),
    }));
  const input = createHash('sha256')
    .update(JSON.stringify([1, cities, polygons]))
    .digest('hex');
  const stored = db.prepare('SELECT input_key,network FROM world_rail WHERE singleton=1').get();
  if (stored?.input_key === input) return JSON.parse(String(stored.network)) as RailNetwork;

  const usable = cities.filter(({ position: [x, y] }) => onLand(x, y, polygons));
  const network = generateRailNetwork(usable, polygons);
  const found = new Set(usable.map(({ id }) => id));
  for (const { id, position } of cities)
    if (!found.has(id))
      network.stations.push({ cityId: id, position, services: [], gap: 'off-land' });
  db.prepare(
    `INSERT INTO world_rail VALUES(1,?,?) ON CONFLICT(singleton)
    DO UPDATE SET input_key=excluded.input_key,network=excluded.network`,
  ).run(input, JSON.stringify(network));
  return network;
}

export function readSavedRailNetwork(db: DatabaseSync): RailNetwork | undefined {
  const stored = db.prepare('SELECT network FROM world_rail WHERE singleton=1').get();
  return stored ? (JSON.parse(String(stored.network)) as RailNetwork) : undefined;
}

export function readRailMap(db: DatabaseSync): RailMapData {
  const network = readSavedRailNetwork(db) ?? inTransaction(db, () => refreshRailNetwork(db));
  const names = Object.fromEntries(
    db
      .prepare('SELECT id,name FROM world_cities')
      .all()
      .map(({ id, name }) => [String(id), String(name)]),
  );
  return { ...(network ?? { lines: [], stations: [] }), names };
}

export function readCityConnections(db: DatabaseSync, cityId: string) {
  const network = readSavedRailNetwork(db) ?? readRailMap(db);
  const ids = new Map<string, RailNetwork['lines'][number]['kind']>();
  for (const line of network.lines) {
    const [a, b] = line.stops;
    if (a === cityId) ids.set(b, line.kind);
    else if (b === cityId) ids.set(a, line.kind);
  }
  const name = db.prepare('SELECT name FROM world_cities WHERE id=?');
  return [...ids]
    .map(([id, kind]) => ({ id, kind, name: String(name.get(id)?.name ?? id) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
