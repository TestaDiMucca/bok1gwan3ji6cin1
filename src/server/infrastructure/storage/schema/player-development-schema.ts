export const playerDevelopmentSchema = `
  ALTER TABLE farm_move_receipts ADD COLUMN source_season_id TEXT REFERENCES seasons(id) ON DELETE SET NULL;
  UPDATE farm_move_receipts AS m SET source_season_id=(
    SELECT s.id FROM farm_decision_receipts d
    JOIN season_schedule g ON g.id=d.source_game_id
    JOIN seasons s ON s.id=g.calendar_season_id
    JOIN teams t ON t.id=m.from_team_id JOIN divisions v ON v.id=t.division_id
    WHERE m.operation_key='farm-decision:' || d.parent_team_id || ':' || d.source_game_id || ':' || d.phase
      AND s.league_id=v.league_id AND d.parent_team_id=m.from_team_id
  ) WHERE m.reason='demotion';
  CREATE INDEX farm_demotions_by_season ON farm_move_receipts(source_season_id,player_id)
    WHERE reason='demotion';
  CREATE TABLE player_development_receipts (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    outcome TEXT NOT NULL CHECK(outcome IN ('added','removed','unchanged','skipped')),
    before_positions TEXT NOT NULL CHECK(json_valid(before_positions)),
    after_positions TEXT NOT NULL CHECK(json_valid(after_positions)),
    evidence TEXT NOT NULL CHECK(json_valid(evidence)),
    PRIMARY KEY(season_id,player_id)
  ) STRICT;
`;

export const playerDevelopmentConversionSchema = `
  CREATE TABLE player_development_receipts_next (
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    outcome TEXT NOT NULL CHECK(outcome IN ('added','removed','converted','unchanged','skipped')),
    before_positions TEXT NOT NULL CHECK(json_valid(before_positions)),
    after_positions TEXT NOT NULL CHECK(json_valid(after_positions)),
    evidence TEXT NOT NULL CHECK(json_valid(evidence)),
    PRIMARY KEY(season_id,player_id)
  ) STRICT;
  INSERT INTO player_development_receipts_next SELECT * FROM player_development_receipts;
  DROP TABLE player_development_receipts;
  ALTER TABLE player_development_receipts_next RENAME TO player_development_receipts;
`;
