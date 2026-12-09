import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import { pointOnLand } from '#helpers/world-map';
import type { WorldCity, WorldSettings } from '#models/management';
import { previewNames } from '#server/management/world/world';

function orderedCities(db: DatabaseSync): WorldCity[] {
  return db
    .prepare(
      `SELECT c.id,c.name,c.time_zone AS timeZone,c.x,c.y,c.revision
    FROM world_cities c LEFT JOIN teams t ON t.city_id=c.id GROUP BY c.id ORDER BY count(t.id),c.name,c.id`,
    )
    .all() as unknown as WorldCity[];
}

export function leagueCities(
  db: DatabaseSync,
  settings: WorldSettings,
  count: number,
  seed: number,
  locale: string,
): WorldCity[] {
  const cities = orderedCities(db);
  const names = new Set(cities.map(({ name }) => name.toLocaleLowerCase()));
  while (cities.length < count) {
    const index = cities.length;
    const base = previewNames(settings, seed + index, locale)[0].city;
    let name = base;
    for (let suffix = 2; names.has(name.toLocaleLowerCase()); suffix++) name = `${base} ${suffix}`;
    names.add(name.toLocaleLowerCase());
    const id = randomUUID();
    const { x, y } = pointOnLand(randomFor(seed, `league-city-${index}`));
    db.prepare('INSERT INTO world_cities(id,name,time_zone,x,y) VALUES (?,?,?,?,?)').run(
      id,
      name,
      settings.timeZone,
      x,
      y,
    );
    cities.push({ id, name, timeZone: settings.timeZone, x, y, revision: 0 });
  }
  return orderedCities(db);
}
