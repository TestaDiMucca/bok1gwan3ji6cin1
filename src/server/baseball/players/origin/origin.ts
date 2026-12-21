import type { DatabaseSync } from 'node:sqlite';
import { foreignPlaces } from '#data/generation/foreign-places';
import { generateOrigin, type OriginCity } from '#helpers/generation/origin';
import type { Birthplace } from '#models/birthplace';
import { invalid, object, validateText } from '#server/application/management/errors';
export function originGenerator(db: DatabaseSync, seed: number) {
  const cities = db
    .prepare('SELECT id,population,locale_weights FROM world_cities ORDER BY id')
    .all()
    .map((row): OriginCity => ({
      id: String(row.id),
      population: Number(row.population),
      localeWeights: JSON.parse(String(row.locale_weights)),
    }));
  const share = Number(
    db.prepare('SELECT abroad_share FROM world_settings').get()?.abroad_share ?? 0.3,
  );
  return (id: string, retainedLocale?: string) =>
    generateOrigin(seed, id, cities, share, foreignPlaces, retainedLocale);
}
export function validatedBirthplace(
  db: DatabaseSync,
  input: Record<string, unknown>,
  previous: Record<string, unknown>,
): Birthplace | undefined {
  if (input.hometown) {
    const cityId = validateText(input.hometown, 'hometown');
    if (!db.prepare('SELECT 1 FROM world_cities WHERE id=?').get(cityId))
      invalid('Choose a city for the hometown.');
    return { kind: 'city', cityId };
  }
  const value = input.birthplace ?? previous.birthplace;
  if (!value) return undefined;
  const row = object(value);
  if (row.kind === 'abroad')
    return {
      kind: 'abroad',
      placeName: validateText(input.abroadPlace || row.placeName, 'birthplace'),
      locale: validateText(row.locale, 'locale', 32),
    };
  if (row.kind !== 'city') invalid('Choose a mapped or abroad birthplace.');
  if (row.kind === 'city' && !Object.hasOwn(input, 'hometown')) {
    if (
      typeof row.cityId !== 'string' ||
      !db.prepare('SELECT 1 FROM world_cities WHERE id=?').get(row.cityId)
    )
      invalid('Choose a city for the hometown.');
    return { kind: 'city', cityId: row.cityId };
  }
  return undefined;
}
