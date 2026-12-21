export const headlineSchema = `
  CREATE TABLE headlines (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    level TEXT NOT NULL CHECK(level IN ('team','league','world')),
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    title TEXT NOT NULL,
    details TEXT NOT NULL CHECK(json_valid(details))
  ) STRICT;
  CREATE TABLE headline_milestones (
    id TEXT PRIMARY KEY,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX headlines_feed ON headlines(level,created_at DESC,id DESC);
  CREATE INDEX headlines_league ON headlines(league_id,level,created_at DESC,id DESC);
  CREATE INDEX headlines_expiry ON headlines(expires_at);
`;
