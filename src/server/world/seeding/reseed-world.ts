import { importBranding } from '#server/application/management/artwork/preserve-artwork';
import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { acquireWorldLease } from '#server/infrastructure/storage/world/world-lease';
import { backUpDatabase } from '#server/infrastructure/storage/world/world-backup';
import { setUpLeagues } from './setup-options.ts';

export async function reseedWorld(directory: string, options: Parameters<typeof setUpLeagues>[1]) {
  using runner = acquireWorldLease(directory);
  using publication = acquireWorldLease(runner.directory, 'publication');
  const staging = mkdtempSync(join(publication.directory, '.reseed-'));
  try {
    const existing = join(publication.directory, 'world.sqlite');
    const messages = seedReplacement(staging, options, existsSync(existing) ? existing : undefined);
    const saved = existsSync(existing)
      ? await backUpWorld(existing, publication.directory)
      : undefined;
    if (existsSync(`${existing}-wal`) || existsSync(`${existing}-shm`)) {
      throw new Error(
        `SQLite still has open files for ${existing}. Close all other connections and retry.`,
      );
    }
    renameSync(join(staging, 'world.sqlite'), existing);
    return { directory: publication.directory, messages, backup: saved };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function seedReplacement(
  staging: string,
  options: Parameters<typeof setUpLeagues>[1],
  previous?: string,
): string[] {
  using database = openLeagueDatabase(staging);
  const messages = setUpLeagues(database, options);
  if (previous) importBranding(database, previous);
  if (database.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok')
    throw new Error('The replacement world failed its SQLite integrity check.');
  checkpoint(database);
  return messages;
}

async function backUpWorld(filename: string, directory: string): Promise<string> {
  using original = new DatabaseSync(filename, { timeout: 0 });
  checkpoint(original);
  return backUpDatabase(original, directory);
}

function checkpoint(database: DatabaseSync): void {
  const checkpoint = database.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  if (checkpoint?.busy !== 0)
    throw new Error(
      'SQLite could not checkpoint the world. Close all other connections and retry.',
    );
}
