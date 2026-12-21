import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { interestPool, interestCountWeights } from '#data/generation/interests';
import { sampleInterests } from '#helpers/generation/weighted-pool';
import { randomFor } from '#helpers/generation/selection';
import { invalid } from '#server/application/management/errors';
import type { InterestOption } from '#models/world-enrichment';

export function readInterests(db: DatabaseSync): InterestOption[] {
  return db
    .prepare('SELECT id,name,weight,rarity FROM world_interests ORDER BY weight DESC,name,id')
    .all() as unknown as InterestOption[];
}
export function syncInterests(db: DatabaseSync) {
  const insert = db.prepare(
    "INSERT INTO world_interests(id,name,weight,rarity) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,weight=excluded.weight,rarity=excluded.rarity WHERE world_interests.rarity<>'imported'",
  );
  for (const entry of interestPool) insert.run(entry.id, entry.name, entry.weight, entry.rarity);
}
export function generatedInterests(seed: number, id: string) {
  return sampleInterests(interestPool, interestCountWeights, randomFor(seed, `${id}/interests`));
}
export function validateInterests(db: DatabaseSync, input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 4 || new Set(input).size !== input.length)
    invalid('Choose up to four distinct interests.');
  const exists = db.prepare('SELECT 1 FROM world_interests WHERE id=?');
  return input.map((id) => {
    if (typeof id !== 'string' || !exists.get(id)) invalid('Choose a known interest.');
    return id;
  });
}
export function fillInterests(
  db: DatabaseSync,
  id: string,
  profile: Record<string, unknown>,
): boolean {
  const legacy = typeof profile.hobbies === 'string' ? profile.hobbies : undefined;
  let imported: string | undefined;
  if (legacy) {
    imported =
      interestPool.find(
        (entry) => entry.name.toLocaleLowerCase('en') === legacy.toLocaleLowerCase('en'),
      )?.id ?? `imported-${createHash('sha256').update(legacy).digest('hex')}`;
    db.prepare(
      "INSERT INTO world_interests(id,name,weight,rarity) VALUES(?,?,0,'imported') ON CONFLICT(id) DO NOTHING",
    ).run(imported, legacy);
    db.prepare(
      'INSERT INTO player_interest_imports(player_id,original_text,interest_id) VALUES(?,?,?) ON CONFLICT(player_id) DO NOTHING',
    ).run(id, legacy, imported);
  }
  if (Array.isArray(profile.interests) && !Object.hasOwn(profile, 'hobbies')) return false;
  if (!Array.isArray(profile.interests))
    profile.interests =
      legacy === undefined ? generatedInterests(0, id) : imported ? [imported] : [];
  delete profile.hobbies;
  return true;
}
export function backfillInterests(db: DatabaseSync) {
  const update = db.prepare('UPDATE players SET player=?,revision=revision+1 WHERE id=?');
  for (const row of db.prepare('SELECT id,player FROM players').all()) {
    const profile = JSON.parse(String(row.player));
    if (fillInterests(db, String(row.id), profile)) update.run(JSON.stringify(profile), row.id);
  }
}
export function interestNames(db: DatabaseSync, ids: readonly string[] | undefined): string[] {
  const read = db.prepare('SELECT name FROM world_interests WHERE id=?');
  return (ids ?? []).map((id) => String(read.get(id)?.name ?? id));
}

export function profileInterests(
  db: DatabaseSync,
  input: Record<string, unknown>,
  previous: Record<string, unknown>,
) {
  return validateInterests(
    db,
    Object.hasOwn(input, 'interests') ? input.interests : (previous.interests ?? []),
  );
}
