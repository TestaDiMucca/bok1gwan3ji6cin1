import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { inTransaction } from '#server/infrastructure/storage/database';

/** Commit the catalog copy first. A restart can safely finish source cleanup without reviving deleted accounts. */
export function importWorldAccounts(
  catalog: DatabaseSync,
  world: DatabaseSync,
  worldId: string,
  directory?: string,
) {
  const imported =
    catalog.prepare('SELECT auth_imported FROM worlds WHERE id=?').get(worldId)?.auth_imported ===
    1;
  if (!imported) {
    const accounts = world.prepare('SELECT * FROM accounts').all();
    const sessions = world.prepare('SELECT * FROM account_sessions').all();
    if (accounts.length && directory) preserveSource(world, directory);
    inTransaction(catalog, () => {
      const insert = catalog.prepare(
        'INSERT INTO accounts(id,username,password_hash,role,disabled,must_change,revision) VALUES(?,?,?,?,?,?,?)',
      );
      for (const row of accounts) {
        insert.run(
          ...['id', 'username', 'password_hash', 'role', 'disabled', 'must_change', 'revision'].map(
            (key) => row[key] as SQLInputValue,
          ),
        );
        if (row.role === 'editor')
          catalog
            .prepare('INSERT INTO world_editors(world_id,account_id) VALUES(?,?)')
            .run(worldId, row.id);
      }
      const session = catalog.prepare(
        'INSERT INTO account_sessions(digest,account_id,expires_at) VALUES(?,?,?)',
      );
      for (const row of sessions) session.run(row.digest, row.account_id, row.expires_at);
      catalog.prepare('UPDATE worlds SET auth_imported=1 WHERE id=?').run(worldId);
    });
  }
  // The old tables remain empty for historical schema compatibility. Live auth uses the catalog.
  inTransaction(world, () => world.exec('DELETE FROM account_sessions; DELETE FROM accounts;'));
}

function preserveSource(world: DatabaseSync, directory: string) {
  const backups = join(directory, 'backups');
  mkdirSync(backups, { recursive: true });
  const destination = join(backups, 'world-before-installation.sqlite');
  if (!existsSync(destination)) world.exec(`VACUUM INTO '${destination.replaceAll("'", "''")}'`);
}
