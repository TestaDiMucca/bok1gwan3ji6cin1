import type { DatabaseSync } from 'node:sqlite';
import { generationLocales } from '#models/generation-locales';
import { originGenerator } from './origin.ts';
function legacyOrigin(db: DatabaseSync, profile: Record<string, unknown>) {
  const validCity =
    typeof profile.hometown === 'string' &&
    Boolean(db.prepare('SELECT 1 FROM world_cities WHERE id=?').get(profile.hometown));
  const locale = typeof profile.locale === 'string' ? profile.locale : 'en-US';
  const unknownLocale = !generationLocales.includes(locale as never);
  const unknownHometown =
    typeof profile.hometown === 'string' && Boolean(profile.hometown) && !validCity;
  return { validCity, locale, unknownLocale, unknownHometown };
}
export function backfillOrigins(db: DatabaseSync) {
  const generate = originGenerator(db, 91241);
  const summary = { mapped: 0, abroad: 0, unknownLocale: 0, unresolved: 0 };
  for (const row of db.prepare('SELECT id,player FROM players ORDER BY id').all()) {
    const profile = JSON.parse(String(row.player));
    if (profile.birthplace) continue;
    const { validCity, locale, unknownLocale, unknownHometown } = legacyOrigin(db, profile);
    const origin = generate(String(row.id), locale);
    if (unknownLocale) summary.unknownLocale++;
    if (unknownLocale || unknownHometown) summary.unresolved++;
    db.prepare(
      'INSERT INTO player_origin_imports(player_id,original_hometown,original_locale) VALUES(?,?,?) ON CONFLICT DO NOTHING',
    ).run(row.id, profile.hometown ?? null, profile.locale ?? null);
    if (validCity) profile.birthplace = { kind: 'city', cityId: profile.hometown };
    else {
      profile.birthplace = unknownHometown
        ? { kind: 'abroad', placeName: profile.hometown, locale }
        : origin.birthplace;
      if (origin.hometown && !unknownHometown) profile.hometown = origin.hometown;
      else delete profile.hometown;
    }
    summary[profile.birthplace.kind === 'city' ? 'mapped' : 'abroad']++;
    db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=?').run(
      JSON.stringify(profile),
      row.id,
    );
  }
  return summary;
}
