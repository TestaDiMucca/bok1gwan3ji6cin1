export const adminSchema = `
  ALTER TABLE seasons RENAME COLUMN engine TO legacy_engine;
  ALTER TABLE seasons ADD COLUMN engine INTEGER NOT NULL DEFAULT 1 CHECK (engine BETWEEN 1 AND 6);
  UPDATE seasons SET engine = legacy_engine;
  ALTER TABLE seasons DROP COLUMN legacy_engine;

  CREATE TABLE playback_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    league_pitch_ms INTEGER NOT NULL CHECK (league_pitch_ms BETWEEN 0 AND 60000),
    round_pause_ms INTEGER NOT NULL CHECK (round_pause_ms BETWEEN 0 AND 3600000),
    exhibition_pitch_ms INTEGER NOT NULL CHECK (exhibition_pitch_ms BETWEEN 1 AND 60000),
    revision INTEGER NOT NULL CHECK (revision > 0)
  ) STRICT;
`;

export const leaguePlaybackSchema = `
  CREATE TABLE league_playback_settings (
    league_id TEXT PRIMARY KEY REFERENCES leagues(id) ON DELETE CASCADE,
    league_pitch_ms INTEGER CHECK (league_pitch_ms BETWEEN 1000 AND 60000),
    round_pause_ms INTEGER CHECK (round_pause_ms BETWEEN 1000 AND 3600000),
    revision INTEGER NOT NULL CHECK (revision > 0)
  ) STRICT;
`;
