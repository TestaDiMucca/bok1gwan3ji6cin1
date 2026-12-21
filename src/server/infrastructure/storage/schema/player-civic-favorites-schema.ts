import type { DatabaseSync } from 'node:sqlite';
import { backfillPlayerCivicFavorites } from '#server/world/civic/player-favorites';

export function playerCivicFavoritesSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE player_civic_favorites (
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      figure_id TEXT NOT NULL REFERENCES civic_figures(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 4),
      affinity REAL NOT NULL CHECK(affinity>0),
      PRIMARY KEY(player_id,position), UNIQUE(player_id,figure_id)
    ) STRICT;
    CREATE TABLE player_civic_refreshes (
      season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE
    ) STRICT;
  `);
  backfillPlayerCivicFavorites(db);
}
