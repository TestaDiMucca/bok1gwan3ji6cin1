import type { DatabaseSync } from 'node:sqlite';
import type { ParkLayout } from '#models/park-layout';
import { economyYear } from '#server/world/city-economy/businesses';

export function parkLayoutSchema(db: DatabaseSync) {
  const columns = db.prepare('PRAGMA table_info(world_parks)').all();
  if (columns.some(({ name }) => name === 'layout')) return;
  db.exec(`ALTER TABLE world_parks ADD COLUMN layout TEXT CHECK(layout IS NULL OR json_valid(layout));
    ALTER TABLE world_parks ADD COLUMN surface TEXT NOT NULL DEFAULT 'grass' CHECK(surface IN ('grass','turf'));
    ALTER TABLE world_parks ADD COLUMN condition REAL NOT NULL DEFAULT 95 CHECK(condition BETWEEN 0 AND 100);
    ALTER TABLE world_parks ADD COLUMN maintenance_year INTEGER;
    ALTER TABLE world_parks ADD COLUMN maintenance_evidence TEXT CHECK(maintenance_evidence IS NULL OR json_valid(maintenance_evidence));
    CREATE TABLE park_maintenance_years (
      park_id TEXT NOT NULL REFERENCES world_parks(id) ON DELETE CASCADE,
      year INTEGER NOT NULL, evidence TEXT NOT NULL CHECK(json_valid(evidence)),
      condition_before REAL NOT NULL, condition_after REAL NOT NULL, PRIMARY KEY(park_id,year)
    ) STRICT;`);
  const year = economyYear(Date.now());
  const update = db.prepare(
    'UPDATE world_parks SET layout=?,condition=?,quirks=?,maintenance_year=? WHERE id=?',
  );
  for (const row of db.prepare('SELECT id,quirks FROM world_parks').all()) {
    const quirks = JSON.parse(String(row.quirks)) as { key: string }[];
    const layout: ParkLayout = {
      version: 1,
      generation: 1,
      seed: String(row.id),
      family: 'custom',
      legacyWalls: true,
      ...(quirks.some((q) => q.key === 'lumpyGrass') && { legacyLumpy: true as const }),
      backdrop: 'seating',
      foul: { left: 38, right: 38, backstop: 55 },
      sections: [{ from: -45, to: 45, type: 'wall', material: 'neutral' }],
    };
    update.run(
      JSON.stringify(layout),
      quirks.some((q) => q.key === 'lumpyGrass') ? 65 : 95,
      JSON.stringify(quirks.filter((q) => q.key !== 'lumpyGrass')),
      year,
      row.id,
    );
  }
}
