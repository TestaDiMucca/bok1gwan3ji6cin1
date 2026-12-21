import { initializeCivicFigures } from '#server/world/civic/travel';
import { updateCivicFavorites } from '#server/world/civic/favorites';
import { refreshRailNetwork } from '#server/world/rail/repository';
import { initializeCityEconomy } from '#server/world/city-economy/businesses';
import { initializeWorldCities } from '#server/world/cities/seeding';
import { reprocessRegions } from '#server/world/cities/regions/reprocess';
import { inTransaction } from '#server/infrastructure/storage/database';
import type { WorldMapData } from '#models/world-map';
import type { WorldDraftCity, WorldSummary } from '#models/world';
import type { DatabaseSync } from 'node:sqlite';

export function initializeWorldDatabase(
  db: DatabaseSync,
  world: WorldSummary,
  fresh: boolean,
  map?: WorldMapData,
  cities?: readonly WorldDraftCity[],
  generateCities = true,
) {
  if (fresh)
    db.prepare('UPDATE world_settings SET name=?, map_data=?').run(
      world.name,
      map ? JSON.stringify(map) : null,
    );
  if (
    db.prepare('SELECT cities_initialized FROM world_generation').get()?.cities_initialized === 0 &&
    !db.prepare('SELECT 1 FROM world_regions LIMIT 1').get()
  )
    reprocessRegions(db);
  initializeWorldCities(db, world.seed, fresh ? cities : undefined, generateCities);
  const now = Date.now();
  initializeCityEconomy(db, world.seed, now);
  inTransaction(db, () => {
    initializeCivicFigures(db, world.seed, now);
    updateCivicFavorites(db);
    refreshRailNetwork(db);
  });
}
