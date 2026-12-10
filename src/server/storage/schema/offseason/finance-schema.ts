/** Storage for future contract operations. No market or roster changes are enabled by this migration. */
export const offseasonFinanceSchema = `
  CREATE TABLE club_budgets (
    team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
    annual_budget INTEGER NOT NULL CHECK(annual_budget>0),
    policy_version TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    migration_exception INTEGER NOT NULL DEFAULT 0 CHECK(migration_exception>=0)
  ) STRICT;
  CREATE TABLE player_contracts (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES players(id),
    team_id TEXT NOT NULL REFERENCES teams(id),
    salary INTEGER NOT NULL CHECK(salary>0),
    seasons INTEGER NOT NULL CHECK(seasons BETWEEN 1 AND 5),
    start_club_season_ordinal INTEGER NOT NULL CHECK(start_club_season_ordinal>0),
    status TEXT NOT NULL CHECK(status IN ('active','released','expired','renewed')),
    policy_version TEXT NOT NULL,
    provenance TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE UNIQUE INDEX one_active_player_contract ON player_contracts(player_id) WHERE status='active';
  CREATE INDEX contracts_by_club ON player_contracts(team_id,status);
  CREATE TABLE club_season_ordinals (
    team_id TEXT NOT NULL REFERENCES teams(id),
    season_id TEXT NOT NULL REFERENCES seasons(id),
    ordinal INTEGER NOT NULL CHECK(ordinal>0),
    PRIMARY KEY(team_id,season_id), UNIQUE(team_id,ordinal)
  ) STRICT;
  CREATE TABLE contract_season_credits (
    contract_id TEXT NOT NULL REFERENCES player_contracts(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    club_season_ordinal INTEGER NOT NULL CHECK(club_season_ordinal>0),
    PRIMARY KEY(contract_id,season_id), UNIQUE(contract_id,club_season_ordinal)
  ) STRICT;
  CREATE TABLE released_salary_obligations (
    contract_id TEXT NOT NULL REFERENCES player_contracts(id) ON DELETE CASCADE,
    club_season_ordinal INTEGER NOT NULL CHECK(club_season_ordinal>0),
    salary INTEGER NOT NULL CHECK(salary>0),
    credited_season_id TEXT REFERENCES seasons(id) ON DELETE SET NULL,
    PRIMARY KEY(contract_id,club_season_ordinal)
  ) STRICT;
  CREATE TABLE offseason_offers (
    id TEXT PRIMARY KEY,
    operation_key TEXT NOT NULL UNIQUE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    salary INTEGER NOT NULL CHECK(salary>0),
    seasons INTEGER NOT NULL CHECK(seasons BETWEEN 1 AND 5),
    start_club_season_ordinal INTEGER NOT NULL CHECK(start_club_season_ordinal>0),
    status TEXT NOT NULL CHECK(status IN ('live','accepted','rejected','withdrawn')),
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE player_market_preferences (
    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    policy_version TEXT NOT NULL,
    preferences TEXT NOT NULL CHECK(json_valid(preferences))
  ) STRICT;
  CREATE TABLE offseason_valuations (
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    policy_version TEXT NOT NULL,
    evidence TEXT NOT NULL CHECK(json_valid(evidence)),
    PRIMARY KEY(player_id,team_id,policy_version)
  ) STRICT;
  CREATE TABLE offseason_transactions (
    id TEXT PRIMARY KEY,
    operation_key TEXT NOT NULL UNIQUE,
    league_id TEXT NOT NULL REFERENCES leagues(id),
    player_id TEXT NOT NULL REFERENCES players(id),
    team_id TEXT NOT NULL REFERENCES teams(id),
    contract_id TEXT REFERENCES player_contracts(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK(kind IN ('signing','renewal','release')),
    source TEXT NOT NULL,
    occurred_at INTEGER NOT NULL
  ) STRICT;
`;
