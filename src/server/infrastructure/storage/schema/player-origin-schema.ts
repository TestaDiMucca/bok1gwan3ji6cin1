import type { DatabaseSync } from 'node:sqlite';
import { backfillOrigins } from '#server/baseball/players/origin/backfill';
export function playerOriginSchema(db: DatabaseSync) {
  db.exec(`ALTER TABLE world_settings ADD COLUMN abroad_share REAL NOT NULL DEFAULT 0.3 CHECK(abroad_share>=0 AND abroad_share<=1);
    ALTER TABLE world_settings ADD COLUMN origin_backfill TEXT NOT NULL DEFAULT '{}';
    CREATE TABLE player_origin_imports(player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,original_hometown TEXT,original_locale TEXT) STRICT;`);
  const summary = backfillOrigins(db);
  db.prepare('UPDATE world_settings SET origin_backfill=?').run(JSON.stringify(summary));
}
