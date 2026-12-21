export const offseasonMarketSchema = `
  CREATE INDEX scouting_by_player_season ON scouting_evaluations(player_id,season_id);
  CREATE TABLE offseason_windows (
    season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE,
    league_id TEXT NOT NULL REFERENCES leagues(id), phase TEXT NOT NULL CHECK(phase IN ('renewing','market','repair','ready','published')),
    round INTEGER NOT NULL DEFAULT 0, seed INTEGER NOT NULL, policy_version TEXT NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0,1)), force_round INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 0, next_due INTEGER, blocked_reason TEXT
  ) STRICT;
  CREATE INDEX offseason_active_windows ON offseason_windows(phase,paused,next_due);
  CREATE TABLE offseason_clock (
    id INTEGER PRIMARY KEY CHECK(id=1), sequence INTEGER NOT NULL DEFAULT 0,
    active_tick INTEGER, next_due INTEGER, paused INTEGER NOT NULL DEFAULT 0, paused_at INTEGER
  ) STRICT;
  INSERT INTO offseason_clock(id) VALUES(1);
  CREATE TABLE club_market_policies (
    team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE, revision INTEGER NOT NULL DEFAULT 0,
    policy TEXT NOT NULL CHECK(json_valid(policy))
  ) STRICT;
  CREATE TABLE offseason_ticks (
    id INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('collecting','settling','finishing','done')),
    policy_version TEXT NOT NULL
  ) STRICT;
  CREATE TABLE offseason_tick_windows (
    tick_id INTEGER NOT NULL REFERENCES offseason_ticks(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES offseason_windows(season_id) ON DELETE CASCADE,
    phase TEXT NOT NULL, round INTEGER NOT NULL, revision INTEGER NOT NULL, draft_revision INTEGER NOT NULL,
    finished INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(tick_id,season_id)
  ) STRICT;
  CREATE TABLE offseason_tick_players (
    tick_id INTEGER NOT NULL REFERENCES offseason_ticks(id) ON DELETE CASCADE, player_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL, player_revision INTEGER NOT NULL, role TEXT NOT NULL,
    source_team_id TEXT, last_team_id TEXT, base TEXT NOT NULL CHECK(json_valid(base)),
    readiness TEXT CHECK(readiness IS NULL OR json_valid(readiness)), evidence TEXT CHECK(evidence IS NULL OR json_valid(evidence)), PRIMARY KEY(tick_id,player_id)
  ) STRICT;
  CREATE INDEX offseason_pool_by_tick ON offseason_tick_players(tick_id,source_team_id,role,ordinal);
  CREATE TABLE offseason_tick_clubs (
    tick_id INTEGER NOT NULL REFERENCES offseason_ticks(id) ON DELETE CASCADE, team_id TEXT NOT NULL,
    season_id TEXT NOT NULL, team_revision INTEGER NOT NULL, budget_revision INTEGER NOT NULL,
    data TEXT NOT NULL CHECK(json_valid(data)), candidates TEXT NOT NULL CHECK(json_valid(candidates)),
    cursor INTEGER NOT NULL DEFAULT 0, evaluated TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(evaluated)),
    collected INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(tick_id,team_id)
  ) STRICT;
  CREATE TABLE offseason_proposals (
    id TEXT PRIMARY KEY, tick_id INTEGER NOT NULL REFERENCES offseason_ticks(id) ON DELETE CASCADE,
    season_id TEXT NOT NULL, team_id TEXT NOT NULL, player_id TEXT NOT NULL, phase TEXT NOT NULL,
    data TEXT NOT NULL CHECK(json_valid(data)), status TEXT NOT NULL DEFAULT 'pending'
      CHECK(status IN ('pending','accepted','rejected','stale'))
  ) STRICT;
  CREATE INDEX offseason_pending_proposals ON offseason_proposals(tick_id,status,phase,player_id);
  CREATE UNIQUE INDEX one_public_offer_per_club_tick ON offseason_proposals(tick_id,team_id) WHERE phase='market';
`;
