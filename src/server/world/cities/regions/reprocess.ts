import type { DatabaseSync } from 'node:sqlite';
import { defaultLocaleWeights, regionAtPoint } from '#data/generation/city-regions';
import { land } from '#helpers/world-map';
import { inTransaction } from '#server/infrastructure/storage/database';
import { readWorldMap } from '#server/world/lifecycle/world-map';
import { generateRegions } from './generate.ts';

/** Replace region settings and realign cities using the saved land outlines. */
export function reprocessRegions(db: DatabaseSync) {
  return inTransaction(db, () => {
    const regions = generateRegions(readWorldMap(db)?.land ?? land);
    const revision = Number(
      db.prepare('SELECT coalesce(max(revision),0)+1 AS revision FROM world_regions').get()
        ?.revision,
    );
    db.exec('DELETE FROM world_regions');
    const insert = db.prepare(
      'INSERT INTO world_regions(id,name,locale_weights,revision,polygons) VALUES(?,?,?,?,?)',
    );
    for (const region of regions)
      insert.run(
        region.id,
        region.name,
        JSON.stringify(region.localeWeights),
        revision,
        JSON.stringify(region.polygons),
      );
    const update = db.prepare(
      'UPDATE world_cities SET region=?,locale_weights=?,revision=revision+1 WHERE id=?',
    );
    const cities = db
      .prepare('SELECT id,x,y,locale_weights,locale_inherited,mixed FROM world_cities')
      .all();
    for (const city of cities) {
      const id = regionAtPoint(Number(city.x), Number(city.y), regions);
      const region = regions.find((item) => item.id === id)!;
      const weights = city.locale_inherited
        ? JSON.stringify(defaultLocaleWeights(id, Boolean(city.mixed), region.localeWeights))
        : String(city.locale_weights);
      update.run(id, weights, city.id);
    }
    return { regions: regions.length, cities: cities.length };
  });
}
