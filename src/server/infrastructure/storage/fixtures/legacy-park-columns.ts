import type { DatabaseSync } from 'node:sqlite';

// Current league fixtures need these columns while constructing a legacy database.
// Remove them before running migrations so the upgrade still exercises both changes.
export function addFixtureParkColumns(db: DatabaseSync) {
  db.exec(`
    CREATE TEMP TABLE world_identity(id INTEGER PRIMARY KEY, world_id TEXT NOT NULL);
    INSERT INTO temp.world_identity VALUES(1,'default');
    ALTER TABLE world_parks ADD COLUMN wall_heights TEXT;
    ALTER TABLE world_parks ADD COLUMN ground_rules TEXT NOT NULL DEFAULT '[]';
  `);
}

export function removeFixtureParkColumns(db: DatabaseSync) {
  db.exec(`
    DROP TABLE temp.world_identity;
    ALTER TABLE world_parks DROP COLUMN wall_heights;
    ALTER TABLE world_parks DROP COLUMN ground_rules;
  `);
}
