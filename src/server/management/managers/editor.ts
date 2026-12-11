import { validateManagerTraits } from '#server/league/managers/strategy/traits';
import { ageOverlayStyles, type AgeOverlayStyle } from '#models/artwork';
import type { DatabaseSync } from 'node:sqlite';
import type { ManagedManager } from '#models/league/manager';
import {
  managerQuirkCatalog,
  managerQuirksConflict,
  type ManagerQuirk,
} from '#models/manager-quirks';
import { managerIdentity } from '#server/league/managers/assignments';
import { conflict, invalid, missing, object, validateText } from '#server/management/errors';
import { validatedArtwork } from '#server/management/portraits';
import { inTransaction } from '#server/storage/database';

export function readManagedManager(db: DatabaseSync, id: string): ManagedManager {
  const row = db
    .prepare(
      'SELECT id,name,portrait,age_lines AS ageLines,quirks,traits,revision FROM managers WHERE id=?',
    )
    .get(id);
  if (!row) missing('Manager not found.');
  return {
    ...managerIdentity(row as unknown as Parameters<typeof managerIdentity>[0]),
    revision: Number(row.revision),
  };
}

export function saveManagedManager(db: DatabaseSync, id: string, input: unknown): ManagedManager {
  const body = object(input);
  const work = () => {
    const previous = readManagedManager(db, id);
    if (body.revision !== previous.revision) conflict();
    const name = validateText(body.name, 'manager name');
    if (
      typeof body.ageLines !== 'number' ||
      !ageOverlayStyles.includes(body.ageLines as AgeOverlayStyle)
    )
      invalid('Choose a valid age overlay.');
    const portrait = validatedArtwork(
      db,
      { recipe: body.portrait },
      { recipe: previous.portrait },
    )!.recipe;
    const quirks = validateManagerQuirks(body.quirks);
    const traits = validateManagerTraits(body.traits ?? previous.traits);
    db.prepare(
      'UPDATE managers SET name=?,portrait=?,age_lines=?,quirks=?,traits=?,revision=revision+1 WHERE id=?',
    ).run(
      name,
      JSON.stringify(portrait),
      body.ageLines,
      JSON.stringify(quirks),
      JSON.stringify(traits),
      id,
    );
    return readManagedManager(db, id);
  };
  return db.isTransaction ? work() : inTransaction(db, work);
}

function validateManagerQuirks(input: unknown): readonly ManagerQuirk[] {
  if (!Array.isArray(input)) invalid('Choose valid manager personalities.');
  const seen = new Set<string>();
  const quirks = input.map((value): ManagerQuirk => {
    const { key, strength } = object(value);
    const definition =
      typeof key === 'string' ? managerQuirkCatalog.find((quirk) => quirk.key === key) : undefined;
    if (!definition || seen.has(definition.key)) invalid('Choose distinct manager personalities.');
    if (typeof strength !== 'number' || !Number.isFinite(strength) || strength < 0 || strength > 1)
      invalid('Personality strength must be between zero and one.');
    seen.add(definition.key);
    return { key: definition.key, strength };
  });
  if (
    quirks.some(({ key }, index) =>
      quirks.slice(index + 1).some(({ key: other }) => managerQuirksConflict(key, other)),
    )
  )
    invalid('Conflicting manager personalities cannot be combined.');
  return quirks;
}
