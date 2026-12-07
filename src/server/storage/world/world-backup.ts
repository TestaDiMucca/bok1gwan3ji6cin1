import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { backup, type DatabaseSync } from 'node:sqlite';

export async function backUpDatabase(database: DatabaseSync, directory: string): Promise<string> {
  const backups = join(directory, 'backups');
  mkdirSync(backups, { recursive: true });
  const timestamp = new Date().toISOString().replaceAll(':', '-');
  const destination = join(backups, `world-${timestamp}-${randomUUID().slice(0, 8)}.sqlite`);
  try {
    await backup(database, destination);
    return destination;
  } catch (error) {
    await unlink(destination).catch(() => {});
    throw error;
  }
}
