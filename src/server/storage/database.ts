import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { env } from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { migrations } from './migrations.ts';
import { trackLongReads } from './long-queries.ts';

export function leagueDataDirectory(): string {
  return resolve(env.BASEBALL_DATA_DIR ?? '.baseball-data');
}

export function openLeagueDatabase(directory?: string): DatabaseSync {
  if (directory !== undefined) mkdirSync(directory, { recursive: true });
  const database = new DatabaseSync(
    directory === undefined ? ':memory:' : resolve(directory, 'world.sqlite'),
    { timeout: 2500 },
  );
  try {
    if (directory !== undefined) database.exec('PRAGMA journal_mode = WAL');
    applyMigrations(database);
    return trackLongReads(database, directory);
  } catch (error) {
    database.close();
    throw error;
  }
}

export function applyMigrations(
  database: DatabaseSync,
  steps: readonly (string | ((database: DatabaseSync) => void))[] = migrations,
): void {
  inTransaction(database, () => {
    const version = Number(database.prepare('PRAGMA user_version').get()?.user_version);
    if (version > steps.length)
      throw new Error('The world database was created by a newer version of The Baseball.');
    for (let index = version; index < steps.length; index++) {
      const step = steps[index];
      if (typeof step === 'string') database.exec(step);
      else step(database);
      database.exec(`PRAGMA user_version = ${index + 1}`);
    }
  });
}

/** Compose related reads against one database snapshot without acquiring a write lock. */
export function readSnapshot<T>(database: DatabaseSync, work: () => T): T {
  if (database.isTransaction) return work();
  database.exec('BEGIN');
  try {
    return work();
  } finally {
    database.exec('ROLLBACK');
  }
}

export function inTransaction<T>(database: DatabaseSync, work: () => T): T {
  if (database.isTransaction) {
    database.exec('SAVEPOINT nested_work');
    try {
      const value = work();
      database.exec('RELEASE nested_work');
      return value;
    } catch (error) {
      database.exec('ROLLBACK TO nested_work; RELEASE nested_work');
      throw error;
    }
  }
  database.exec('BEGIN IMMEDIATE');
  try {
    const value = work();
    database.exec('COMMIT');
    return value;
  } catch (error) {
    if (database.isTransaction) database.exec('ROLLBACK');
    throw error;
  }
}
