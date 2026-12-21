import type { DatabaseSync } from 'node:sqlite';
import { randomFor } from '#helpers/generation/selection';
import { cityDefaults } from '#server/world/cities/defaults';
import { defaultLocaleWeights } from '#data/generation/city-regions';
import { syncInterests, backfillInterests } from '#server/baseball/players/interests';

export function worldEnrichmentSchema(db: DatabaseSync) {
  db.exec(`ALTER TABLE world_cities ADD COLUMN population INTEGER NOT NULL DEFAULT 250000 CHECK(population>0);
    ALTER TABLE world_cities ADD COLUMN region TEXT NOT NULL DEFAULT 'northWest';
    ALTER TABLE world_cities ADD COLUMN host_override TEXT CHECK(host_override IN ('topLevel','lowerLevel','hometownOnly'));
    ALTER TABLE world_cities ADD COLUMN locale_weights TEXT NOT NULL DEFAULT '{"version":1,"weights":{}}' CHECK(json_valid(locale_weights));
    ALTER TABLE world_cities ADD COLUMN locale_inherited INTEGER NOT NULL DEFAULT 1 CHECK(locale_inherited IN (0,1));
    ALTER TABLE world_cities ADD COLUMN mixed INTEGER NOT NULL DEFAULT 0 CHECK(mixed IN (0,1));
    ALTER TABLE world_cities ADD COLUMN scene TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(scene));
    CREATE TABLE world_interests(id TEXT PRIMARY KEY,name TEXT NOT NULL,weight REAL NOT NULL CHECK(weight>=0),rarity TEXT NOT NULL CHECK(rarity IN ('veryCommon','common','rare','veryRare','imported'))) STRICT;
    CREATE TABLE player_interest_imports(player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,original_text TEXT NOT NULL,interest_id TEXT NOT NULL REFERENCES world_interests(id)) STRICT;
    CREATE TABLE world_generation(id INTEGER PRIMARY KEY CHECK(id=1),cities_initialized INTEGER NOT NULL DEFAULT 0);
    INSERT INTO world_generation(id,cities_initialized) SELECT 1,CASE WHEN EXISTS(SELECT 1 FROM world_cities) OR EXISTS(SELECT 1 FROM teams) OR EXISTS(SELECT 1 FROM management_activity) THEN 1 ELSE 0 END;`);
  syncInterests(db);
  const update = db.prepare(
    'UPDATE world_cities SET population=?,region=?,host_override=?,locale_weights=?,scene=? WHERE id=?',
  );
  for (const row of db.prepare('SELECT id,x,y FROM world_cities').all()) {
    const hosts = Boolean(db.prepare('SELECT 1 FROM teams WHERE city_id=?').get(row.id));
    const draw = randomFor(91241, `${row.id}/population`)();
    const population = hosts
      ? 250000 + Math.floor(draw * 7750000)
      : 1000 + Math.floor(draw * 78999);
    const value = cityDefaults(String(row.id), Number(row.x), Number(row.y), population);
    update.run(
      population,
      value.region,
      hosts ? 'topLevel' : null,
      JSON.stringify(value.localeWeights),
      JSON.stringify(value.scene),
      row.id,
    );
  }
  const cities = db.prepare('SELECT id,region FROM world_cities ORDER BY population DESC,id').all();
  for (const row of cities.slice(0, Math.ceil(cities.length * 0.05)))
    db.prepare('UPDATE world_cities SET mixed=1,locale_weights=? WHERE id=?').run(
      JSON.stringify(
        defaultLocaleWeights(row.region as Parameters<typeof defaultLocaleWeights>[0], true),
      ),
      row.id,
    );
  backfillInterests(db);
}
