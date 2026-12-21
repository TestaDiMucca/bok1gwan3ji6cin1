import type { DatabaseSync } from 'node:sqlite';
import { defaultLocaleWeights, regionNames } from '#data/generation/city-regions';
import { generationLocales, type GenerationLocale } from '#models/generation-locales';
import {
  regionIds,
  type LocaleWeights,
  type RegionId,
  type WorldRegion,
} from '#models/world-enrichment';
import { conflict, invalid, object, validateText } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';

export function readRegions(db: DatabaseSync): WorldRegion[] {
  const rows = db.prepare('SELECT * FROM world_regions ORDER BY rowid').all();
  if (rows.some((row) => row.polygons != null)) {
    return rows.map((row) => ({
      id: String(row.id) as RegionId,
      name: String(row.name),
      localeWeights: validateLocaleWeights(
        JSON.parse(String(row.locale_weights)),
        defaultLocaleWeights(String(row.id) as RegionId),
      ),
      revision: Number(row.revision),
      polygons: JSON.parse(String(row.polygons)),
    }));
  }
  return regionIds.map((id) => {
    const row = rows.find((item) => item.id === id);
    return {
      id,
      name: row ? String(row.name) : regionNames[id],
      localeWeights: row
        ? validateLocaleWeights(JSON.parse(String(row.locale_weights)), defaultLocaleWeights(id))
        : defaultLocaleWeights(id),
      revision: Number(row?.revision ?? 0),
    };
  });
}

export function validateLocaleWeights(input: unknown, defaults: LocaleWeights): LocaleWeights {
  const row = object(input);
  const weights = object(row.weights);
  if (
    row.version !== 1 ||
    Object.keys(weights).some((key) => !generationLocales.includes(key as GenerationLocale))
  )
    invalid('Choose supported city locales.');
  const result = Object.fromEntries(
    generationLocales.map((id) => {
      const value = weights[id] ?? defaults.weights[id] ?? 0;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
        invalid('Locale weights must be finite and nonnegative.');
      return [id, value];
    }),
  ) as Record<GenerationLocale, number>;
  const total = Object.values(result).reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || total <= 0)
    invalid('Give at least one locale a positive weight with a finite total.');
  return { version: 1, weights: result };
}

export function saveRegion(db: DatabaseSync, id: string, input: unknown) {
  const regionId = id as RegionId;
  if (!readRegions(db).some((region) => region.id === regionId)) invalid('Choose a valid region.');
  const body = object(input);
  const name = validateText(body.name, 'region name');
  const weights = validateLocaleWeights(body.localeWeights, defaultLocaleWeights(regionId));
  return inTransaction(db, () => {
    const previous = readRegions(db).find((region) => region.id === regionId)!;
    if (body.revision !== previous.revision) conflict();
    db.prepare(
      `INSERT INTO world_regions(id,name,locale_weights,revision) VALUES(?,?,?,1)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,locale_weights=excluded.locale_weights,revision=world_regions.revision+1`,
    ).run(id, name, JSON.stringify(weights));
    const update = db.prepare(
      'UPDATE world_cities SET locale_weights=?,revision=revision+1 WHERE id=?',
    );
    for (const city of db
      .prepare('SELECT id,mixed FROM world_cities WHERE region=? AND locale_inherited=1')
      .all(id))
      update.run(
        JSON.stringify(defaultLocaleWeights(regionId, Boolean(city.mixed), weights)),
        city.id,
      );
    return readRegions(db).find((region) => region.id === regionId)!;
  });
}
