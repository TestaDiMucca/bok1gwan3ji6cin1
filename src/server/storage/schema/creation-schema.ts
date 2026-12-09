export const creationSchema = `
  CREATE TABLE league_creation_drafts (
    id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL CHECK(revision>=1),
    version INTEGER NOT NULL CHECK(version=1),
    configuration TEXT NOT NULL CHECK(json_valid(configuration)),
    completed_league_id TEXT,
    updated_at INTEGER NOT NULL
  ) STRICT;
`;
