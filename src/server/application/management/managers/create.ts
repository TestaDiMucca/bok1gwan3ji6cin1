import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { generatedManagerTraits } from '#server/baseball/league/managers/strategy/traits';
import { defaultNonPlayerPortrait } from '#server/application/management/portraits';
import { object, validateText } from '#server/application/management/errors';
import { readManagedManager, saveManagedManager } from './editor.ts';

export function createManagedManager(db: DatabaseSync, value: unknown) {
  const input = object(value);
  const name =
    input.name === undefined
      ? validateText(input.firstName, 'first name', 60) +
        ' ' +
        validateText(input.lastName, 'last name', 60)
      : validateText(input.name, 'manager name');
  const id = randomUUID();
  const portrait = defaultNonPlayerPortrait(id);
  db.prepare('INSERT INTO managers(id,name,portrait,age_lines,traits) VALUES(?,?,?,?,?)').run(
    id,
    name,
    JSON.stringify(portrait),
    1,
    JSON.stringify(generatedManagerTraits(id)),
  );
  if (input.portrait !== undefined || input.traits !== undefined)
    saveManagedManager(db, id, { ...readManagedManager(db, id), ...input, name, revision: 0 });
  return readManagedManager(db, id);
}
