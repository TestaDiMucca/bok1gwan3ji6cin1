import type { DatabaseSync } from 'node:sqlite';

export function civicRailSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE civic_figures (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      gender TEXT NOT NULL CHECK(gender IN ('F','M')),
      hometown_id TEXT NOT NULL REFERENCES world_cities(id),
      interests TEXT NOT NULL CHECK(json_valid(interests)),
      portrait TEXT NOT NULL CHECK(json_valid(portrait)),
      revision INTEGER NOT NULL DEFAULT 0,
      next_day TEXT NOT NULL
    ) STRICT;
    CREATE INDEX civic_hometowns ON civic_figures(hometown_id);
    CREATE TABLE civic_visits (
      figure_id TEXT NOT NULL REFERENCES civic_figures(id) ON DELETE CASCADE,
      arrival TEXT NOT NULL,
      departure TEXT CHECK(departure IS NULL OR departure >= arrival),
      city_id TEXT NOT NULL REFERENCES world_cities(id),
      PRIMARY KEY(figure_id,arrival)
    ) STRICT;
    CREATE UNIQUE INDEX civic_current_visit ON civic_visits(figure_id) WHERE departure IS NULL;
    CREATE INDEX civic_city_visits ON civic_visits(city_id,departure);
    CREATE TABLE world_rail (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      input_key TEXT NOT NULL,
      network TEXT NOT NULL CHECK(json_valid(network))
    ) STRICT;
    CREATE TRIGGER invalidate_rail_map AFTER UPDATE OF map_data ON world_settings
      WHEN old.map_data IS NOT new.map_data
    BEGIN
      DELETE FROM world_rail;
    END;
  `);
}
