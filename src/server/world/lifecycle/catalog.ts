import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { WorldSummary } from '#models/world';
import { inTransaction } from '#server/infrastructure/storage/database';

const schema = `
CREATE TABLE IF NOT EXISTS worlds (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, seed INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','paused','deleting')),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  auth_imported INTEGER NOT NULL DEFAULT 0 CHECK(auth_imported IN (0,1))
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS one_default_world ON worlds(is_default) WHERE is_default=1;
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('editor','admin')),disabled INTEGER NOT NULL DEFAULT 0,
  must_change INTEGER NOT NULL DEFAULT 1,revision INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS account_sessions (
  digest TEXT PRIMARY KEY,account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS account_sessions_user ON account_sessions(account_id);
CREATE TABLE IF NOT EXISTS world_editors (
  world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  PRIMARY KEY(world_id,account_id)
) STRICT;`;

export function openWorldCatalog(directory?: string): DatabaseSync {
  if (directory) mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(directory ? join(directory, 'installation.sqlite') : ':memory:');
  try {
    db.exec('PRAGMA foreign_keys=ON');
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (version > 3)
      throw new Error('The installation catalog was created by a newer version of The Baseball.');
    if (version === 0)
      inTransaction(db, () => {
        db.exec(schema);
        db.exec('PRAGMA user_version=1');
      });
    if (version < 2)
      db.exec(
        `CREATE TABLE IF NOT EXISTS world_lifecycle(world_id TEXT PRIMARY KEY REFERENCES worlds(id),phase TEXT NOT NULL DEFAULT 'running',paused_at INTEGER); PRAGMA user_version=2;`,
      );
    if (version < 3)
      inTransaction(db, () =>
        db.exec(`CREATE TABLE civic_templates (
        id TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK(json_valid(payload)),
        updated_at INTEGER NOT NULL, exporter TEXT NOT NULL
      ) STRICT;
      PRAGMA user_version=3;`),
      );
    db.prepare(
      "UPDATE worlds SET name='First World' WHERE is_default=1 AND name='The Baseball'",
    ).run();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function catalogWorlds(db: DatabaseSync): WorldSummary[] {
  return db
    .prepare(
      `SELECT w.id,w.name,w.seed,coalesce(p.phase,w.status) AS status,w.is_default AS isDefault FROM worlds w LEFT JOIN world_lifecycle p ON p.world_id=w.id ORDER BY w.is_default DESC,w.id`,
    )
    .all()
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      seed: Number(row.seed),
      status: row.status as WorldSummary['status'],
      isDefault: Boolean(row.isDefault),
    }));
}

export function ensureDefaultWorld(catalog: DatabaseSync, world: DatabaseSync) {
  const name = String(world.prepare('SELECT name FROM world_settings').get()!.name);
  const seed = Number(
    world.prepare('SELECT seed FROM seasons ORDER BY rowid LIMIT 1').get()?.seed ?? 0,
  );
  catalog
    .prepare(
      "INSERT INTO worlds(id,name,seed,is_default) VALUES('default',?,?,1) ON CONFLICT(id) DO NOTHING",
    )
    .run(name, seed);
}

/** Storage primitive for a prepared world. The creation UI and seeded cities arrive in later packages. */
export function addCatalogWorld(catalog: DatabaseSync, name: string, seed: number): WorldSummary {
  if (
    !name.trim() ||
    name.length > 120 ||
    !Number.isSafeInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff
  )
    throw new Error('Invalid world name or seed.');
  const id = randomUUID();
  catalog.prepare('INSERT INTO worlds(id,name,seed) VALUES(?,?,?)').run(id, name.trim(), seed);
  return { id, name: name.trim(), seed, status: 'running', isDefault: false };
}

export function worldDirectory(
  root: string | undefined,
  world: Pick<WorldSummary, 'id' | 'isDefault'>,
) {
  if (root === undefined) return undefined;
  if (world.isDefault && world.id === 'default') return root;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(world.id))
    throw new Error('Invalid world directory key.');
  return join(root, 'worlds', world.id);
}

export function grantWorldEditor(catalog: DatabaseSync, worldId: string, accountId: string) {
  return inTransaction(catalog, () => {
    catalog
      .prepare('INSERT INTO world_editors(world_id,account_id) VALUES(?,?) ON CONFLICT DO NOTHING')
      .run(worldId, accountId);
  });
}
