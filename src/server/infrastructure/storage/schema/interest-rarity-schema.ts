import type { DatabaseSync } from 'node:sqlite';

export function interestRaritySchema(db: DatabaseSync) {
  db.exec(`
    PRAGMA defer_foreign_keys=ON;
    ALTER TABLE player_interest_imports RENAME TO player_interest_imports_old;
    ALTER TABLE world_interests RENAME TO world_interests_old;

    CREATE TABLE world_interests(
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      weight REAL NOT NULL CHECK(weight>=0),
      rarity TEXT NOT NULL CHECK(rarity IN ('veryCommon','common','rare','veryRare','imported'))
    ) STRICT;
    INSERT INTO world_interests SELECT * FROM world_interests_old;

    CREATE TABLE player_interest_imports(
      player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      original_text TEXT NOT NULL,
      interest_id TEXT NOT NULL REFERENCES world_interests(id)
    ) STRICT;
    INSERT INTO player_interest_imports SELECT * FROM player_interest_imports_old;

    DROP TABLE player_interest_imports_old;
    DROP TABLE world_interests_old;
  `);
}
