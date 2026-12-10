export const offseasonSnapshotSchema = `
  CREATE TABLE offseason_player_snapshots (
    operation_key TEXT NOT NULL,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
    PRIMARY KEY(operation_key,player_id,team_id)
  ) STRICT;
  CREATE TABLE player_workload_carry (
    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    club_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    after_completed INTEGER NOT NULL,
    history TEXT NOT NULL CHECK(json_valid(history))
  ) STRICT;
`;
