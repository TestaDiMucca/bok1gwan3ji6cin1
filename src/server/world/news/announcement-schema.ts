export const announcementSchema = `
  CREATE TABLE headlines_new (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL,
    level TEXT NOT NULL CHECK(level IN ('team','league','world')),
    team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
    league_id TEXT REFERENCES leagues(id) ON DELETE CASCADE,
    season_id TEXT REFERENCES seasons(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
    title TEXT NOT NULL, details TEXT NOT NULL CHECK(json_valid(details))
  ) STRICT;
  INSERT INTO headlines_new SELECT * FROM headlines;
  DROP TABLE headlines;
  ALTER TABLE headlines_new RENAME TO headlines;
  CREATE INDEX headlines_feed ON headlines(level,created_at DESC,id DESC);
  CREATE INDEX headlines_league ON headlines(league_id,level,created_at DESC,id DESC);
  CREATE INDEX headlines_expiry ON headlines(expires_at);
  CREATE TABLE headline_announcements (id TEXT PRIMARY KEY) STRICT;
`;
