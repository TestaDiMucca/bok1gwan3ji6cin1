export const managementSchema = `
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('editor', 'admin')),
    disabled INTEGER NOT NULL DEFAULT 0,
    must_change INTEGER NOT NULL DEFAULT 1,
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE account_sessions (
    digest TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX account_sessions_user ON account_sessions(account_id);
  CREATE TABLE management_activity (
    id INTEGER PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    subject TEXT NOT NULL,
    at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE world_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    time_zone TEXT NOT NULL,
    pools TEXT NOT NULL CHECK (json_valid(pools)),
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  INSERT INTO world_settings VALUES (1, 'The Baseball', coalesce((
    SELECT calendar_time_zone FROM seasons WHERE scheduling_mode = 'monthly' ORDER BY rowid LIMIT 1
  ), 'UTC'), '[]', 0);
  CREATE TABLE world_cities (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    time_zone TEXT NOT NULL,
    x REAL NOT NULL, y REAL NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  ALTER TABLE teams ADD COLUMN city_id TEXT REFERENCES world_cities(id);
  ALTER TABLE teams ADD COLUMN primary_color TEXT NOT NULL DEFAULT '#295444';
  ALTER TABLE teams ADD COLUMN secondary_color TEXT NOT NULL DEFAULT '#e0ad70';
  ALTER TABLE teams ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE roster_players ADD COLUMN retired INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE roster_players ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE leagues ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE leagues ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE league_drafts (
    league_id TEXT PRIMARY KEY REFERENCES leagues(id),
    revision INTEGER NOT NULL DEFAULT 0,
    configuration TEXT NOT NULL CHECK (json_valid(configuration))
  ) STRICT;
  CREATE TABLE season_divisions (
    season_id TEXT NOT NULL REFERENCES seasons(id),
    division_id TEXT NOT NULL REFERENCES divisions(id),
    name TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    PRIMARY KEY (season_id, division_id)
  ) STRICT;
  CREATE TABLE season_clubs (
    season_id TEXT NOT NULL,
    division_id TEXT NOT NULL,
    team_id TEXT NOT NULL REFERENCES teams(id),
    ordinal INTEGER NOT NULL,
    time_zone TEXT NOT NULL,
    PRIMARY KEY (season_id, team_id),
    FOREIGN KEY (season_id, division_id) REFERENCES season_divisions(season_id, division_id)
  ) STRICT;
  INSERT INTO season_divisions SELECT s.id,d.id,d.name,d.ordinal FROM seasons s JOIN divisions d ON d.league_id=s.league_id;
  INSERT INTO season_clubs SELECT sd.season_id,t.division_id,t.id,t.ordinal,t.time_zone FROM teams t JOIN season_divisions sd ON sd.division_id=t.division_id;
`;
