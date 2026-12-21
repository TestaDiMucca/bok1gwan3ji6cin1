import type { DatabaseSync } from 'node:sqlite';
import { generatedManagerTraits } from '#server/baseball/league/managers/strategy/traits';

export function managerStrategySchema(db: DatabaseSync): void {
  db.exec(`ALTER TABLE managers ADD COLUMN traits TEXT CHECK(traits IS NULL OR json_valid(traits));
    ALTER TABLE manager_stats ADD COLUMN lineup_changes INTEGER NOT NULL DEFAULT 0 CHECK(lineup_changes>=0);
    ALTER TABLE manager_stats ADD COLUMN rotation_changes INTEGER NOT NULL DEFAULT 0 CHECK(rotation_changes>=0);
    CREATE TABLE manager_working_plans (
      season_id TEXT NOT NULL,team_id TEXT NOT NULL,plan TEXT NOT NULL CHECK(json_valid(plan)),
      PRIMARY KEY(season_id,team_id),
      FOREIGN KEY(season_id,team_id) REFERENCES season_clubs(season_id,team_id) ON DELETE CASCADE
    ) STRICT;
    CREATE TABLE manager_strategy_receipts (
      game_id TEXT NOT NULL REFERENCES league_game_results(game_id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      PRIMARY KEY(game_id,team_id)
    ) STRICT;`);
  const update = db.prepare('UPDATE managers SET traits=? WHERE id=? AND traits IS NULL');
  for (const row of db.prepare('SELECT id FROM managers ORDER BY id').all())
    update.run(JSON.stringify(generatedManagerTraits(String(row.id))), row.id);
}
