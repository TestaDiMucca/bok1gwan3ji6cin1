export const scoutingSchema = `
  DROP TABLE scouting_evaluations;
  CREATE TABLE scouting_evaluations (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL,
    grade TEXT CHECK(grade IN ('A','B','C','D','F')),
    games INTEGER NOT NULL CHECK(games >= 0),
    model_version TEXT NOT NULL,
    public_report TEXT NOT NULL CHECK(json_valid(public_report)),
    private_evaluation TEXT NOT NULL CHECK(json_valid(private_evaluation)),
    PRIMARY KEY(season_id,player_id)
  ) STRICT;
  CREATE TABLE scouting_refreshes (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    period TEXT NOT NULL,
    games INTEGER NOT NULL,
    PRIMARY KEY(season_id,period)
  ) STRICT;
`;
