export const pitchingStreakSchema = `
  CREATE TABLE league_pitching_streak_games (
    game_id TEXT PRIMARY KEY REFERENCES league_streak_games(game_id) ON DELETE CASCADE,
    complete INTEGER NOT NULL CHECK(complete IN (0,1))
  ) STRICT;
  CREATE TABLE league_pitching_streak_observations (
    game_id TEXT NOT NULL REFERENCES league_pitching_streak_games(game_id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
    pitcher_id TEXT NOT NULL,
    actions TEXT NOT NULL,
    PRIMARY KEY(game_id,season_id,pitcher_id)
  ) STRICT;
  CREATE INDEX league_pitching_streak_subject
    ON league_pitching_streak_observations(pitcher_id,phase,season_id);
`;
