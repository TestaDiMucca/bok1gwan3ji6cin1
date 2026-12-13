export const streakSchema = `
  CREATE TABLE league_streak_games (
    game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE,
    batting_complete INTEGER NOT NULL CHECK(batting_complete IN (0, 1)),
    pitching_evidence TEXT NOT NULL CHECK(json_valid(pitching_evidence))
  ) STRICT;
  CREATE TABLE league_streak_observations (
    game_id TEXT NOT NULL REFERENCES league_streak_games(game_id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular', 'postseason')),
    subject_kind TEXT NOT NULL CHECK(subject_kind IN ('player', 'team')),
    subject_id TEXT NOT NULL,
    observation TEXT NOT NULL CHECK(json_valid(observation)),
    PRIMARY KEY(game_id, season_id, subject_kind, subject_id)
  ) STRICT;
  CREATE INDEX league_streak_subject ON league_streak_observations(subject_kind, subject_id, phase, season_id);
`;
