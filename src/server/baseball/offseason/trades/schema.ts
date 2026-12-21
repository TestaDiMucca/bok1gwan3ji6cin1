export const tradeSchema = `
  CREATE TABLE trade_rounds (
    season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE,
    tick_key TEXT NOT NULL, completed_at INTEGER NOT NULL, evidence TEXT NOT NULL CHECK(json_valid(evidence))
  ) STRICT;
  CREATE TABLE club_trades (
    id TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK(json_valid(payload)),
    team_a TEXT NOT NULL REFERENCES teams(id), team_b TEXT NOT NULL REFERENCES teams(id),
    season_a TEXT NOT NULL REFERENCES seasons(id), season_b TEXT NOT NULL REFERENCES seasons(id),
    occurred_at INTEGER NOT NULL, evidence TEXT NOT NULL CHECK(json_valid(evidence))
  ) STRICT;
  CREATE TABLE trade_contract_segments (
    new_contract_id TEXT PRIMARY KEY REFERENCES player_contracts(id),
    prior_contract_id TEXT NOT NULL UNIQUE REFERENCES player_contracts(id),
    trade_key TEXT NOT NULL, from_team_id TEXT NOT NULL REFERENCES teams(id),
    to_team_id TEXT NOT NULL REFERENCES teams(id), occurred_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE trade_legs (
    trade_id TEXT NOT NULL REFERENCES club_trades(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id), from_team_id TEXT NOT NULL REFERENCES teams(id),
    to_team_id TEXT NOT NULL REFERENCES teams(id), assignment_id TEXT NOT NULL REFERENCES teams(id),
    PRIMARY KEY(trade_id,player_id)
  ) STRICT;
  CREATE INDEX trade_legs_player ON trade_legs(player_id,trade_id);
  CREATE TABLE trade_roster_moves (
    trade_id TEXT NOT NULL REFERENCES club_trades(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id), team_id TEXT NOT NULL REFERENCES teams(id),
    PRIMARY KEY(trade_id,player_id)
  ) STRICT;
  CREATE INDEX trade_roster_moves_player ON trade_roster_moves(player_id,trade_id);
  CREATE TABLE player_designations (
    id TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id),
    team_id TEXT NOT NULL REFERENCES teams(id), prior_assignment TEXT NOT NULL REFERENCES teams(id),
    trade_id TEXT NOT NULL REFERENCES club_trades(id), created_at INTEGER NOT NULL,
    resolved_at INTEGER, resolution TEXT, claim_team_id TEXT REFERENCES teams(id)
  ) STRICT;
  CREATE UNIQUE INDEX one_pending_designation ON player_designations(team_id) WHERE resolved_at IS NULL;
  CREATE UNIQUE INDEX one_designation_per_player ON player_designations(player_id) WHERE resolved_at IS NULL;
`;
