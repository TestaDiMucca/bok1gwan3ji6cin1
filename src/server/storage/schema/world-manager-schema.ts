import type { DatabaseSync } from 'node:sqlite';

/** Manager identities survive club removal; season assignments retain the historical relationship. */
export function migrateWorldManagers(db: DatabaseSync): void {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='managers'").get())
    return;
  db.exec(`
    CREATE TABLE managers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      portrait TEXT NOT NULL CHECK(json_valid(portrait)),
      age_lines INTEGER NOT NULL CHECK(age_lines IN (1,2)),
      quirks TEXT CHECK(quirks IS NULL OR json_valid(quirks)),
      revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0)
    ) STRICT;
    INSERT INTO managers(id,name,portrait,age_lines,quirks,revision)
      SELECT id,name,portrait,age_lines,quirks,revision FROM club_managers;
    CREATE TABLE world_season_managers (
      season_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      manager_id TEXT NOT NULL REFERENCES managers(id),
      PRIMARY KEY(season_id,team_id),
      UNIQUE(season_id,manager_id),
      FOREIGN KEY(season_id,team_id) REFERENCES season_clubs(season_id,team_id) ON DELETE CASCADE
    ) STRICT;
    INSERT INTO world_season_managers SELECT season_id,team_id,manager_id FROM season_managers;
    DROP TABLE season_managers;
    DROP TABLE club_managers;
    ALTER TABLE world_season_managers RENAME TO season_managers;
    CREATE INDEX season_managers_by_manager ON season_managers(manager_id);
    CREATE TRIGGER season_manager_available BEFORE INSERT ON season_managers
    WHEN EXISTS (
      SELECT 1 FROM season_managers a JOIN seasons s ON s.id=a.season_id
      LEFT JOIN season_playoffs p ON p.season_id=s.id
      WHERE a.manager_id=NEW.manager_id AND (a.season_id<>NEW.season_id OR a.team_id<>NEW.team_id)
        AND (s.schedule_published=0 OR (p.champion_team_id IS NULL AND
          s.number=(SELECT max(current.number) FROM seasons current WHERE current.league_id=s.league_id AND current.schedule_published=1)))
    ) BEGIN SELECT RAISE(ABORT,'Manager already has an active season assignment'); END;
    CREATE TRIGGER published_manager_assignment BEFORE UPDATE ON season_managers
    WHEN (SELECT schedule_published FROM seasons WHERE id=OLD.season_id)=1
      AND (OLD.manager_id<>NEW.manager_id OR OLD.team_id<>NEW.team_id OR OLD.season_id<>NEW.season_id)
    BEGIN SELECT RAISE(ABORT,'Published manager assignments cannot be changed'); END;
  `);
}
