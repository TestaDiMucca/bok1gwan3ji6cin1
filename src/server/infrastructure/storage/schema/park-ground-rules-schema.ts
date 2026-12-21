import type { DatabaseSync } from 'node:sqlite';

export function parkGroundRulesSchema(db: DatabaseSync) {
  const columns = db.prepare('PRAGMA table_info(world_parks)').all();
  if (!columns.some(({ name }) => name === 'ground_rules'))
    db.exec(
      "ALTER TABLE world_parks ADD COLUMN ground_rules TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(ground_rules))",
    );
}
