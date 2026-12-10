import type { WorldMapData } from '#models/world-map';
import type { WorldDraftCity } from '#models/world';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { initializeWorldCities } from '#server/cities/seeding';
import type { DatabaseSync } from 'node:sqlite';
import { openLeagueDatabase } from '#server/storage/database';
import { acquireWorldLease } from '#server/storage/world/world-lease';
import type { WorldSummary } from '#models/world';
import { catalogWorlds, ensureDefaultWorld, openWorldCatalog, worldDirectory } from './catalog.ts';
import { importWorldAccounts } from './import-accounts.ts';
import { bindWorldAccounts } from './account-ownership.ts';

export interface WorldStorage {
  readonly world: WorldSummary;
  readonly database: DatabaseSync;
  readonly directory?: string;
}
export function openInstallation(directory?: string) {
  const leases = new Map<string, ReturnType<typeof acquireWorldLease>>();
  const worlds: WorldStorage[] = [];
  const rootLease = directory ? acquireWorldLease(directory) : undefined;
  const root = rootLease?.directory ?? directory;
  const catalog = (() => {
    try {
      return openWorldCatalog(root);
    } catch (error) {
      rootLease?.close();
      throw error;
    }
  })();
  function open(
    world: WorldSummary,
    map?: WorldMapData,
    cities?: readonly WorldDraftCity[],
    generateCities = true,
  ) {
    const location = worldDirectory(root, world);
    const fresh = location ? !existsSync(join(location, 'world.sqlite')) : true;
    if (!world.isDefault && location) leases.set(world.id, acquireWorldLease(location));
    const database = openLeagueDatabase(location);
    try {
      if (fresh)
        database
          .prepare('UPDATE world_settings SET name=?, map_data=?')
          .run(world.name, map ? JSON.stringify(map) : null);
      initializeWorldCities(database, world.seed, fresh ? cities : undefined, generateCities);
      importWorldAccounts(catalog, database, world.id, location);
      bindWorldAccounts(database, catalog, world.id);
      const context = { world, database, directory: location };
      worlds.push(context);
      return context;
    } catch (error) {
      database.close();
      leases.get(world.id)?.close();
      throw error;
    }
  }
  function release(id: string) {
    const index = worlds.findIndex((value) => value.world.id === id);
    if (index >= 0) {
      const [context] = worlds.splice(index, 1);
      if (context.database.isOpen) context.database.close();
    }
    leases.get(id)?.close();
    leases.delete(id);
  }
  function close() {
    for (const world of [...worlds]) release(world.world.id);
    for (const lease of leases.values()) lease.close();
    leases.clear();
    if (catalog.isOpen) catalog.close();
    rootLease?.close();
  }
  try {
    if (!catalogWorlds(catalog).length) {
      const initial = openLeagueDatabase(root);
      try {
        ensureDefaultWorld(catalog, initial);
      } finally {
        initial.close();
      }
    }
    for (const world of catalogWorlds(catalog)) if (world.status !== 'deleting') open(world);
    return { catalog, worlds, directory: root, open, release, close };
  } catch (error) {
    close();
    throw error;
  }
}
