import type { DatabaseSync } from 'node:sqlite';
import { legacyRegionPolygons } from '#data/generation/legacy-region-polygons';
import { defaultLocaleWeights } from '#data/generation/city-regions';
import { regionIds } from '#models/world-enrichment';
import { conflict, invalid, object } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { readRegions } from './regions.ts';

/** Combine source land and cities into the destination, retaining its settings. */
export function mergeRegions(db: DatabaseSync, input: unknown) {
  const body = object(input);
  return inTransaction(db, () => {
    const regions = readRegions(db);
    const source = regions.find((region) => region.id === body.source);
    const destination = regions.find((region) => region.id === body.destination);
    if (!source || !destination || source.id === destination.id)
      return invalid('Choose two different regions.');
    if (
      source.revision !== body.sourceRevision ||
      destination.revision !== body.destinationRevision
    )
      conflict();
    const polygons = (region: typeof source) =>
      region.polygons ?? legacyRegionPolygons[region.id as (typeof regionIds)[number]];
    const insert = db.prepare(`INSERT INTO world_regions(id,name,locale_weights,revision,polygons)
      VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET polygons=excluded.polygons`);
    for (const region of regions)
      insert.run(
        region.id,
        region.name,
        JSON.stringify(region.localeWeights),
        region.revision,
        JSON.stringify(polygons(region)),
      );
    db.prepare('UPDATE world_regions SET polygons=?,revision=revision+1 WHERE id=?').run(
      JSON.stringify([...polygons(destination), ...polygons(source)]),
      destination.id,
    );
    const update = db.prepare(
      'UPDATE world_cities SET region=?,locale_weights=?,revision=revision+1 WHERE id=?',
    );
    for (const city of db
      .prepare('SELECT id,locale_weights,locale_inherited,mixed FROM world_cities WHERE region=?')
      .all(source.id)) {
      const weights = city.locale_inherited
        ? JSON.stringify(
            defaultLocaleWeights(destination.id, Boolean(city.mixed), destination.localeWeights),
          )
        : String(city.locale_weights);
      update.run(destination.id, weights, city.id);
    }
    db.prepare('DELETE FROM world_regions WHERE id=?').run(source.id);
    return readRegions(db).find((region) => region.id === destination.id)!;
  });
}
