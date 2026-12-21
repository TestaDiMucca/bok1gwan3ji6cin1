export const gameMetricTables = `
  CREATE TABLE league_game_streak_metrics (
    game_id TEXT NOT NULL REFERENCES league_streak_games(game_id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
    player_id TEXT NOT NULL,
    metric TEXT NOT NULL CHECK(metric IN ('reaching','quality')),
    result TEXT NOT NULL CHECK(result IN ('+','-','?','0')),
    PRIMARY KEY(game_id,season_id,player_id,metric)
  ) STRICT;
  CREATE INDEX game_streak_metrics_by_player ON league_game_streak_metrics(player_id,metric,phase,season_id);
  CREATE TABLE league_game_metric_boundaries (
    league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
    season_number INTEGER NOT NULL, slate INTEGER NOT NULL, calendar_slot INTEGER NOT NULL,
    game_id TEXT NOT NULL, PRIMARY KEY(league_id,phase)
  ) STRICT;
  INSERT INTO league_game_metric_boundaries
  SELECT league_id,phase,number,slate,calendar_slot,id FROM (
    SELECT s.league_id,g.phase,s.number,g.slate,g.calendar_slot,g.id,
      row_number() OVER (PARTITION BY s.league_id,g.phase
        ORDER BY s.number DESC,g.slate DESC,g.calendar_slot DESC,g.id DESC) AS rank
    FROM season_schedule g JOIN seasons s ON s.id=g.calendar_season_id
    JOIN league_game_results r ON r.game_id=g.id
  ) WHERE rank=1;
`;

export const gameMetricSchema =
  gameMetricTables +
  `
  CREATE TABLE stats_current_extra_streaks_new (
    league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    metric TEXT NOT NULL CHECK(metric IN ('reaching','scoreless','quality')),
    value INTEGER CHECK(value IS NULL OR value>0),
    PRIMARY KEY(league_id,phase,player_id,metric)
  ) STRICT;
  INSERT INTO stats_current_extra_streaks_new SELECT * FROM stats_current_extra_streaks WHERE metric='scoreless';
  DROP TABLE stats_current_extra_streaks;
  ALTER TABLE stats_current_extra_streaks_new RENAME TO stats_current_extra_streaks;
`;
