import type { DatabaseSync } from 'node:sqlite';

export function fieldingTotalsSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE stats_fielding_receipts (
      game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE
    ) STRICT;
    CREATE TABLE stats_fielding_totals (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      phase TEXT NOT NULL,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL,
      position TEXT NOT NULL,
      counts TEXT NOT NULL CHECK(json_valid(counts)),
      PRIMARY KEY(season_id,phase,team_id,player_id,position)
    ) STRICT;
  `);
}
