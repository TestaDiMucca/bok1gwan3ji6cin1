import type { DatabaseSync } from 'node:sqlite';
import { createClubManagers, freezeSeasonManagers } from '#server/baseball/league/managers/assignments';

export function managerSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE club_managers (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL CHECK(ordinal >= 1),
      name TEXT NOT NULL,
      portrait TEXT NOT NULL CHECK(json_valid(portrait)),
      age_lines INTEGER NOT NULL CHECK(age_lines IN (1,2)),
      UNIQUE(team_id,ordinal),
      UNIQUE(team_id,id)
    ) STRICT;
    CREATE TABLE season_managers (
      season_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      manager_id TEXT NOT NULL,
      PRIMARY KEY(season_id,team_id),
      FOREIGN KEY(season_id,team_id) REFERENCES season_clubs(season_id,team_id) ON DELETE CASCADE,
      FOREIGN KEY(team_id,manager_id) REFERENCES club_managers(team_id,id) ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX season_managers_by_manager ON season_managers(manager_id);
    ALTER TABLE league_game_results ADD COLUMN manager_moves TEXT CHECK(manager_moves IS NULL OR json_valid(manager_moves));
  `);
  for (const { id } of db.prepare('SELECT id FROM teams ORDER BY id').all())
    createClubManagers(db, String(id), 2000);
  const current = db.prepare(`SELECT s.id FROM seasons s WHERE s.schedule_published=1
    AND s.number=(SELECT max(next.number) FROM seasons next WHERE next.league_id=s.league_id AND next.schedule_published=1)
    AND NOT EXISTS (SELECT 1 FROM season_playoffs p WHERE p.season_id=s.id AND p.champion_team_id IS NOT NULL)`);
  for (const { id } of current.all()) freezeSeasonManagers(db, String(id));
}

export function managerEditorSchema(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(club_managers)').all();
  if (!columns.some(({ name }) => name === 'revision'))
    db.exec('ALTER TABLE club_managers ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
  if (!columns.some(({ name }) => name === 'quirks'))
    db.exec(
      'ALTER TABLE club_managers ADD COLUMN quirks TEXT CHECK(quirks IS NULL OR json_valid(quirks))',
    );
}
