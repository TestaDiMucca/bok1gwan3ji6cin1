import type { DatabaseSync } from 'node:sqlite';

export function publicStatsSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS park_stats_receipts (
      game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE,
      park_id TEXT, revision INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS park_team_stats (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      park_id TEXT NOT NULL, revision INTEGER NOT NULL, team_id TEXT NOT NULL,
      games INTEGER NOT NULL, offense TEXT NOT NULL CHECK(json_valid(offense)),
      defense TEXT NOT NULL CHECK(json_valid(defense)),
      PRIMARY KEY(season_id,park_id,revision,team_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS park_stats_by_park ON park_team_stats(park_id,season_id,revision);
    CREATE TABLE IF NOT EXISTS park_player_stats (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      park_id TEXT NOT NULL, revision INTEGER NOT NULL, team_id TEXT NOT NULL, player_id TEXT NOT NULL,
      batting TEXT NOT NULL CHECK(json_valid(batting)),
      missing TEXT NOT NULL CHECK(json_valid(missing)),
      PRIMARY KEY(season_id,park_id,revision,team_id,player_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS public_role_stats (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL, player_id TEXT NOT NULL, games INTEGER NOT NULL,
      known_games INTEGER NOT NULL, dh_games INTEGER NOT NULL,
      PRIMARY KEY(season_id,team_id,player_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS public_field_coverage (
      season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL, player_id TEXT NOT NULL, position TEXT NOT NULL,
      games INTEGER NOT NULL, chances INTEGER NOT NULL, errors INTEGER NOT NULL,
      PRIMARY KEY(season_id,team_id,player_id,position)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS park_stats_by_player ON park_player_stats(player_id,season_id);
  `);
}

export function repairPublicStatsSchema(db: DatabaseSync) {
  const tables = new Set(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
      .map((r) => r.name),
  );
  const rebuild = [
    'park_stats_receipts',
    'park_team_stats',
    'park_player_stats',
    'public_role_stats',
    'public_field_coverage',
    'park_pitcher_stats',
  ].some((name) => !tables.has(name));
  publicStatsSchema(db);
  db.exec(`CREATE TABLE IF NOT EXISTS park_pitcher_stats (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    park_id TEXT NOT NULL, revision INTEGER NOT NULL, team_id TEXT NOT NULL, player_id TEXT NOT NULL,
    pitching TEXT NOT NULL CHECK(json_valid(pitching)),
    missing TEXT NOT NULL CHECK(json_valid(missing)),
    PRIMARY KEY(season_id,park_id,revision,team_id,player_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS park_pitchers_by_player ON park_pitcher_stats(player_id,season_id);`);
  // Receipts from the earlier schema cannot prove role or pitching coverage.
  if (rebuild) resetPublicStatsEvidence(db);
}

export function repairParkPlayerTeamScope(db: DatabaseSync) {
  const key = db
    .prepare('PRAGMA table_info(park_player_stats)')
    .all()
    .filter((column) => Number(column.pk) > 0)
    .sort((a, b) => Number(a.pk) - Number(b.pk))
    .map((column) => column.name);
  const expected = ['season_id', 'park_id', 'revision', 'team_id', 'player_id'];
  if (key.length === expected.length && key.every((name, index) => name === expected[index]))
    return;
  // The old key combines a traded player's club stints. Rebuild from game evidence.
  db.exec('DROP TABLE IF EXISTS park_player_stats');
  publicStatsSchema(db);
  resetPublicStatsEvidence(db);
}

function resetPublicStatsEvidence(db: DatabaseSync) {
  db.exec(`DELETE FROM park_stats_receipts;
    DELETE FROM park_team_stats; DELETE FROM park_player_stats; DELETE FROM park_pitcher_stats;
    DELETE FROM public_role_stats; DELETE FROM public_field_coverage;
    UPDATE stats_progress SET revision=revision+1,ordinary_revision=ordinary_revision+1 WHERE singleton=1;`);
}
