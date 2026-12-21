import { generateCityPopulation } from '#server/world/cities/population/population';
import { readWorldMap } from '#server/world/lifecycle/world-map';
import { cityCanHost, type LeagueClass } from '#models/league/classification';
import { readCities, readCity } from '#server/world/cities/repository';
import { initializeCity } from '#server/world/cities/editor';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import { pointOnLand } from '#helpers/world-map';
import type { WorldCity, WorldSettings } from '#models/management';
import { previewNames } from '#server/application/management/world/world';

export function eligibleLeagueCities(db: DatabaseSync, classification: LeagueClass): WorldCity[] {
  const counts = new Map(
    db
      .prepare('SELECT city_id,count(*) AS total FROM teams GROUP BY city_id')
      .all()
      .map((row) => [String(row.city_id), Number(row.total)]),
  );
  return readCities(db)
    .filter((city) => cityCanHost(classification, city.hostTier))
    .sort(
      (a, b) =>
        (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
}

export function leagueCities(
  db: DatabaseSync,
  settings: WorldSettings,
  count: number,
  seed: number,
  locale: string,
  classification: LeagueClass = 'sun',
): WorldCity[] {
  const cities = eligibleLeagueCities(db, classification);
  const names = new Set(cities.map(({ name }) => name.toLocaleLowerCase()));
  while (cities.length < count) {
    const index = cities.length;
    const base = previewNames(settings, seed + index, locale)[0].city;
    let name = base;
    for (let suffix = 2; names.has(name.toLocaleLowerCase()); suffix++) name = `${base} ${suffix}`;
    names.add(name.toLocaleLowerCase());
    const id = randomUUID();
    const { x, y } = pointOnLand(randomFor(seed, `league-city-${index}`), readWorldMap(db)?.land);
    db.prepare('INSERT INTO world_cities(id,name,x,y,population) VALUES (?,?,?,?,?)').run(
      id,
      name,
      x,
      y,
      generateCityPopulation('topLevel', seed, `league-city-${index}`),
    );
    initializeCity(db, id, x, y);
    cities.push(readCity(db, id)!);
  }
  return eligibleLeagueCities(db, classification);
}
