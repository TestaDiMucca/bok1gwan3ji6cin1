export const substitutionSchema = `
  ALTER TABLE seasons RENAME COLUMN engine TO legacy_engine;
  ALTER TABLE seasons ADD COLUMN engine INTEGER NOT NULL DEFAULT 1 CHECK (engine BETWEEN 1 AND 5);
  UPDATE seasons SET engine = legacy_engine;
  ALTER TABLE seasons DROP COLUMN legacy_engine;
  ALTER TABLE seasons RENAME COLUMN scorer_version TO legacy_scorer;
  ALTER TABLE seasons ADD COLUMN scorer_version INTEGER NOT NULL DEFAULT 1 CHECK (scorer_version BETWEEN 1 AND 3);
  UPDATE seasons SET scorer_version = legacy_scorer;
  ALTER TABLE seasons DROP COLUMN legacy_scorer;

  CREATE TABLE club_injuries (
    id INTEGER PRIMARY KEY,
    club_id TEXT NOT NULL REFERENCES teams(id),
    player_id TEXT NOT NULL REFERENCES roster_players(id),
    originating_game_id TEXT REFERENCES scheduled_games(id),
    after_completed INTEGER NOT NULL CHECK (after_completed >= 0),
    games_out INTEGER NOT NULL CHECK (games_out > 0)
  ) STRICT;
  CREATE INDEX club_injuries_by_club ON club_injuries(club_id);
  CREATE INDEX scheduled_games_by_home ON scheduled_games(home_team_id);
  CREATE INDEX scheduled_games_by_away ON scheduled_games(away_team_id);
`;
