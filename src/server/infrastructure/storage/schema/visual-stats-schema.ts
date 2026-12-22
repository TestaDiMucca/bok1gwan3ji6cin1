import type { DatabaseSync } from 'node:sqlite';

export function visualStatsSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS visual_stats_receipts (
      game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE,
      evidence INTEGER NOT NULL CHECK(evidence IN (0,1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS visual_player_stats (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      line TEXT NOT NULL CHECK(json_valid(line)),
      PRIMARY KEY(season_id,phase,team_id,player_id,version)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS visual_stats_by_player ON visual_player_stats(player_id,season_id,phase);
  `);
}
