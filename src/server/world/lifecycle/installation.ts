import { initializeWorldDatabase } from './initialize.ts';
import { runAdminTask } from '#server/infrastructure/workers/admin-runner';
import type { WorldMapData } from '#models/world-map';
import type { WorldDraftCity } from '#models/world';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { acquireWorldLease } from '#server/infrastructure/storage/world/world-lease';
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
    prepared = false,
  ) {
    const location = worldDirectory(root, world);
    const fresh = location ? !existsSync(join(location, 'world.sqlite')) : true;
    if (!world.isDefault && location && !leases.has(world.id))
      leases.set(world.id, acquireWorldLease(location));
    const database = openLeagueDatabase(location);
    try {
      if (!prepared) initializeWorldDatabase(database, world, fresh, map, cities, generateCities);
      database.prepare('UPDATE world_identity SET world_id=? WHERE id=1').run(world.id);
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
  async function openNew(
    world: WorldSummary,
    map?: WorldMapData,
    cities?: readonly WorldDraftCity[],
    generateCities = true,
  ) {
    const location = worldDirectory(root, world);
    if (!location || world.isDefault) return open(world, map, cities, generateCities);
    leases.set(world.id, acquireWorldLease(location));
    try {
      await runAdminTask({
        kind: 'initialize',
        directory: location,
        world,
        map,
        cities,
        generateCities,
      });
      return open(world, map, cities, generateCities, true);
    } catch (error) {
      leases.get(world.id)?.close();
      leases.delete(world.id);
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
    return { catalog, worlds, directory: root, open, openNew, release, close };
  } catch (error) {
    close();
    throw error;
  }
}
