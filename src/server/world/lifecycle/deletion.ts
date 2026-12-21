import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorldSummary } from '#models/world';
import { worldDirectory } from './catalog.ts';
/** The default save shares a directory with installation data, so remove only its owned files. */
export async function removeWorldFiles(root: string | undefined, world: WorldSummary) {
  const directory = worldDirectory(root, world);
  if (!directory) return;
  if (!world.isDefault) {
    await rm(directory, { recursive: true, force: true });
    return;
  }
  for (const entry of await readdir(directory)) {
    if (entry === 'backups' || /^world\.sqlite(?:-wal|-shm|-journal)?$/.test(entry))
      await rm(join(directory, entry), { recursive: true, force: true });
  }
}
