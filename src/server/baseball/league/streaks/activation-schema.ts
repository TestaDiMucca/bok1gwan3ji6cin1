// Games at or before this per-league schedule boundary predate tracking, even if they finish later.
export const streakActivationSchema = `
  CREATE TABLE league_streak_boundaries (
    league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
    phase TEXT NOT NULL CHECK(phase IN ('regular','postseason')),
    scope TEXT NOT NULL CHECK(scope IN ('batting','pitching')),
    season_number INTEGER NOT NULL,
    slate INTEGER NOT NULL,
    calendar_slot INTEGER NOT NULL,
    game_id TEXT NOT NULL,
    PRIMARY KEY(league_id,phase,scope)
  ) STRICT;

  INSERT INTO league_streak_boundaries
  SELECT league_id,phase,'batting',season_number,slate,calendar_slot,id FROM (
    SELECT s.league_id,g.phase,s.number AS season_number,g.slate,g.calendar_slot,g.id,
      row_number() OVER (PARTITION BY s.league_id,g.phase
        ORDER BY s.number DESC,g.slate DESC,g.calendar_slot DESC,g.id DESC) AS position
    FROM season_schedule g JOIN seasons s ON s.id=g.calendar_season_id
    JOIN league_game_results r ON r.game_id=g.id
    WHERE NOT EXISTS (
      SELECT 1 FROM league_streak_observations o JOIN seasons os ON os.id=o.season_id
      JOIN scheduled_games og ON og.id=o.game_id
      WHERE os.league_id=s.league_id AND o.phase=g.phase
        AND (os.number,og.slate,CASE WHEN og.season_id=o.season_id THEN og.slot ELSE og.away_slot END,og.id)
            <= (s.number,g.slate,g.calendar_slot,g.id)
    )
  ) WHERE position=1;

  INSERT INTO league_streak_boundaries
  SELECT league_id,phase,'pitching',season_number,slate,calendar_slot,id FROM (
    SELECT s.league_id,g.phase,s.number AS season_number,g.slate,g.calendar_slot,g.id,
      row_number() OVER (PARTITION BY s.league_id,g.phase
        ORDER BY s.number DESC,g.slate DESC,g.calendar_slot DESC,g.id DESC) AS position
    FROM season_schedule g JOIN seasons s ON s.id=g.calendar_season_id
    JOIN league_game_results r ON r.game_id=g.id
    WHERE NOT EXISTS (
      SELECT 1 FROM league_pitching_streak_observations o JOIN seasons os ON os.id=o.season_id
      JOIN scheduled_games og ON og.id=o.game_id
      WHERE os.league_id=s.league_id AND o.phase=g.phase
        AND (os.number,og.slate,CASE WHEN og.season_id=o.season_id THEN og.slot ELSE og.away_slot END,og.id)
            <= (s.number,g.slate,g.calendar_slot,g.id)
    )
  ) WHERE position=1;
`;
