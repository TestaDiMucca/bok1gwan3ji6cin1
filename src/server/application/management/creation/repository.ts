import type { DatabaseSync } from 'node:sqlite';
import type { CreationRecord, CreationListEntry, LeagueCreation } from '#models/league/creation';
import { inTransaction } from '#server/infrastructure/storage/database';
import { conflict, missing, validateText } from '#server/application/management/errors';
import { validateCreation } from './validation.ts';

export function readCreation(db: DatabaseSync, id: string): CreationRecord {
  const row = db.prepare('SELECT * FROM league_creation_drafts WHERE id=?').get(id);
  if (!row) missing('League setup draft not found.');
  return {
    id,
    revision: Number(row.revision),
    configuration: JSON.parse(String(row.configuration)) as LeagueCreation,
    completedLeagueId:
      row.completed_league_id == null ? undefined : String(row.completed_league_id),
  };
}
export function listCreations(db: DatabaseSync): CreationListEntry[] {
  return db
    .prepare(
      `SELECT id,revision,configuration ->> '$.name' AS name,json_array_length(configuration,'$.teams') AS teamCount,COALESCE(configuration ->> '$.classification','sun') AS classification FROM league_creation_drafts WHERE completed_league_id IS NULL ORDER BY updated_at DESC,id`,
    )
    .all() as unknown as CreationListEntry[];
}
export function storeCreation(
  db: DatabaseSync,
  id: string,
  revision: unknown,
  input: unknown,
  now = Date.now(),
): CreationRecord {
  validateText(id, 'draft ID');
  const configuration = validateCreation(input);
  const work = () => {
    const previous = db
      .prepare('SELECT revision,completed_league_id FROM league_creation_drafts WHERE id=?')
      .get(id);
    if ((previous?.revision ?? 0) !== revision || previous?.completed_league_id) conflict();
    db.prepare(
      `INSERT INTO league_creation_drafts(id,revision,version,configuration,updated_at) VALUES(?,?,1,?,?)
      ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,configuration=excluded.configuration,updated_at=excluded.updated_at`,
    ).run(id, Number(revision) + 1, JSON.stringify(configuration), now);
    return readCreation(db, id);
  };
  return db.isTransaction ? work() : inTransaction(db, work);
}
export function deleteCreation(db: DatabaseSync, id: string, revision: unknown) {
  if (
    !db
      .prepare(
        'DELETE FROM league_creation_drafts WHERE id=? AND revision=? AND completed_league_id IS NULL',
      )
      .run(id, Number(revision)).changes
  )
    conflict();
}
