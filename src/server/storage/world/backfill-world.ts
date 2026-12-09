import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import { pointOnLand } from '#helpers/world-map';

export function backfillWorld(db: DatabaseSync) {
  const locations = db
    .prepare('SELECT DISTINCT location,time_zone FROM teams ORDER BY location,time_zone')
    .all();
  const city = db.prepare('INSERT INTO world_cities(id,name,time_zone,x,y) VALUES (?,?,?,?,?)');
  const team = db.prepare('UPDATE teams SET city_id=? WHERE location=? AND time_zone=?');
  for (const [{ location, time_zone }, index] of locations.map(
    (row, index) => [row, index] as const,
  )) {
    const random = randomFor(91241, `${location}/${time_zone}`);
    const { x, y } = pointOnLand(random);
    const id = `legacy-city-${index + 1}`;
    city.run(id, location, time_zone, x, y);
    team.run(id, location, time_zone);
  }
}
