import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { openLeagueDatabase } from '#server/storage/database';
import { acquireWorldLease } from '#server/storage/world-lease';
import { setUpLeagues } from './setup-options.ts';

export async function reseedWorld(directory: string, options: Parameters<typeof setUpLeagues>[1]) {
  using runner = acquireWorldLease(directory);
  using publication = acquireWorldLease(runner.directory, 'publication');
  const staging = mkdtempSync(join(publication.directory, '.reseed-'));
  try {
    const messages = seedReplacement(staging, options);
    const existing = join(publication.directory, 'world.sqlite');
    const saved = existsSync(existing) ? await backUpWorld(existing, publication.directory) : undefined;
    if (existsSync(`${existing}-wal`) || existsSync(`${existing}-shm`)) {
      throw new Error(`SQLite still has open files for ${existing}. Close all other connections and retry.`);
    }
    renameSync(join(staging, 'world.sqlite'), existing);
    return { directory: publication.directory, messages, backup: saved };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function seedReplacement(staging: string, options: Parameters<typeof setUpLeagues>[1]): string[] {
  using database = openLeagueDatabase(staging);
  const messages = setUpLeagues(database, options);
  if (database.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('The replacement world failed its SQLite integrity check.');
  checkpoint(database);
  return messages;
}

async function backUpWorld(filename: string, directory: string): Promise<string> {
  using original = new DatabaseSync(filename, { timeout: 0 });
  checkpoint(original);
  const backups = join(directory, 'backups');
  mkdirSync(backups, { recursive: true });
  const timestamp = new Date().toISOString().replaceAll(':', '-');
  const destination = join(backups, `world-${timestamp}-${randomUUID().slice(0, 8)}.sqlite`);
  await backup(original, destination);
  return destination;
}

function checkpoint(database: DatabaseSync): void {
  const checkpoint = database.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  if (checkpoint?.busy !== 0) throw new Error('SQLite could not checkpoint the world. Close all other connections and retry.');
}
