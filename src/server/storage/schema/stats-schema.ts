export const statsSchema = `
  CREATE TABLE stats_receipts (
    game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE
  ) STRICT;
  CREATE TABLE stats_player_totals (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL,
    batting TEXT NOT NULL CHECK(json_valid(batting)),
    pitching TEXT NOT NULL CHECK(json_valid(pitching)),
    batting_missing TEXT NOT NULL CHECK(json_valid(batting_missing)),
    pitching_missing TEXT NOT NULL CHECK(json_valid(pitching_missing)),
    PRIMARY KEY(season_id,phase,team_id,player_id)
  ) STRICT;
  CREATE INDEX stats_players_by_person ON stats_player_totals(player_id,season_id,phase);
  CREATE INDEX stats_players_by_team ON stats_player_totals(team_id,season_id,phase);
  CREATE TABLE stats_team_totals (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    games INTEGER NOT NULL,
    batting TEXT NOT NULL CHECK(json_valid(batting)),
    pitching TEXT NOT NULL CHECK(json_valid(pitching)),
    batting_missing TEXT NOT NULL CHECK(json_valid(batting_missing)),
    pitching_missing TEXT NOT NULL CHECK(json_valid(pitching_missing)),
    PRIMARY KEY(season_id,phase,team_id)
  ) STRICT;
  CREATE INDEX stats_teams_by_team ON stats_team_totals(team_id,season_id,phase);
  CREATE TABLE stats_positions (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL,
    position TEXT NOT NULL,
    PRIMARY KEY(season_id,phase,team_id,player_id,position)
  ) STRICT;
  CREATE INDEX stats_positions_by_position ON stats_positions(season_id,phase,position,player_id,team_id);
  CREATE TABLE stats_progress (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    revision INTEGER NOT NULL DEFAULT 0,
    ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1))
  ) STRICT;
  INSERT INTO stats_progress(singleton) VALUES(1);
`;
