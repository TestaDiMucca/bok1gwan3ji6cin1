import type { DatabaseSync } from 'node:sqlite';
import { civicInfluence } from '#server/world/civic/influence';

export function civicProfileSchema(db: DatabaseSync) {
  db.exec(`
    ALTER TABLE civic_figures ADD COLUMN influence INTEGER NOT NULL DEFAULT 50
      CHECK(influence BETWEEN 1 AND 100);
    CREATE TABLE civic_favorites (
      figure_id TEXT NOT NULL REFERENCES civic_figures(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 4),
      PRIMARY KEY(figure_id,position),
      UNIQUE(figure_id,player_id)
    ) STRICT;
    CREATE TABLE civic_favorite_refreshes (
      season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE
    ) STRICT;
  `);
  const seed = Number(db.prepare('SELECT seed FROM city_economy_state').get()?.seed ?? 0);
  const update = db.prepare('UPDATE civic_figures SET influence=? WHERE id=?');
  for (const row of db.prepare('SELECT id FROM civic_figures').all()) {
    const id = String(row.id);
    update.run(civicInfluence(seed, id), id);
  }
}
