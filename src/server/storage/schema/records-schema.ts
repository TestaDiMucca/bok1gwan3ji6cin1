export const recordsSchema = `
  CREATE TABLE record_candidates (
    tier TEXT NOT NULL, phase TEXT NOT NULL, kind TEXT NOT NULL, candidate_id TEXT NOT NULL,
    subject_type TEXT NOT NULL, subject_id TEXT NOT NULL, league_id TEXT NOT NULL,
    season_id TEXT, value INTEGER NOT NULL CHECK(value>0),
    PRIMARY KEY(tier,phase,kind,candidate_id)
  ) STRICT;
  CREATE INDEX record_candidate_ranking ON record_candidates(tier,phase,kind,value DESC,candidate_id);
  CREATE TABLE record_leaders (
    tier TEXT NOT NULL, phase TEXT NOT NULL, kind TEXT NOT NULL, candidate_id TEXT NOT NULL,
    PRIMARY KEY(tier,phase,kind),
    FOREIGN KEY(tier,phase,kind,candidate_id)
      REFERENCES record_candidates(tier,phase,kind,candidate_id) ON DELETE CASCADE
  ) STRICT;
  CREATE TABLE record_counts (
    tier TEXT NOT NULL, phase TEXT NOT NULL, kind TEXT NOT NULL, subject_id TEXT NOT NULL,
    value INTEGER NOT NULL CHECK(value>0), PRIMARY KEY(tier,phase,kind,subject_id)
  ) STRICT;
  CREATE TABLE record_game_receipts (
    game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE
  ) STRICT;
  CREATE TABLE record_season_receipts (
    season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE
  ) STRICT;
  CREATE TABLE record_season_stats_receipts (
    season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE
  ) STRICT;
  CREATE TABLE record_streak_rebuild (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), cursor TEXT NOT NULL, ready INTEGER NOT NULL CHECK(ready IN (0,1))
  ) STRICT;
  INSERT INTO record_streak_rebuild VALUES(1,'',0);
`;
