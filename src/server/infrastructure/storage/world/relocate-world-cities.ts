import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import { onLand, pointOnLand } from '#helpers/world-map';

export function relocateWorldCities(db: DatabaseSync) {
  const move = db.prepare('UPDATE world_cities SET x=?,y=?,revision=revision+1 WHERE id=?');
  for (const city of db.prepare('SELECT id,x,y FROM world_cities ORDER BY id').all()) {
    if (onLand(Number(city.x), Number(city.y))) continue;
    const random = randomFor(91241, String(city.id));
    const { x, y } = pointOnLand(random);
    move.run(x, y, city.id);
  }
}
