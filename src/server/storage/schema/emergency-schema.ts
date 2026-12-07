export const emergencySchema = `
  ALTER TABLE seasons RENAME COLUMN engine TO legacy_engine;
  ALTER TABLE seasons ADD COLUMN engine INTEGER NOT NULL DEFAULT 1 CHECK (engine BETWEEN 1 AND 7);
  UPDATE seasons SET engine = legacy_engine;
  ALTER TABLE seasons DROP COLUMN legacy_engine;

  ALTER TABLE league_game_results ADD COLUMN forfeiting_side TEXT CHECK (forfeiting_side IN ('away','home'));
  ALTER TABLE league_game_results ADD COLUMN counts_stats INTEGER NOT NULL DEFAULT 1 CHECK (counts_stats IN (0,1));

  CREATE VIEW decided_league_games AS
  SELECT r.game_id, r.forfeiting_side, r.counts_stats,
    CASE r.forfeiting_side WHEN 'away' THEN 'home' WHEN 'home' THEN 'away'
      ELSE CASE WHEN run.away_runs>run.home_runs THEN 'away' WHEN run.home_runs>run.away_runs THEN 'home' END END AS winner,
    case when r.counts_stats=1 then run.away_runs else 0 end AS away_runs,
    case when r.counts_stats=1 then run.home_runs else 0 end AS home_runs
  FROM league_game_results r JOIN league_game_runs run ON run.game_id=r.game_id;

  DROP VIEW regular_team_records;
  CREATE VIEW regular_team_records AS
    WITH sides AS (
      SELECT coalesce(g.away_season_id, g.season_id) AS seasonId, g.away_team_id AS teamId,
        d.winner='away' AS won, d.winner='home' AS lost, d.away_runs AS scored, d.home_runs AS allowed
      FROM scheduled_games g JOIN decided_league_games d ON d.game_id=g.id WHERE g.phase='regular'
      UNION ALL
      SELECT g.season_id, g.home_team_id, d.winner='home', d.winner='away', d.home_runs, d.away_runs
      FROM scheduled_games g JOIN decided_league_games d ON d.game_id=g.id WHERE g.phase='regular'
    )
    SELECT seasonId, teamId, coalesce(sum(won),0) AS wins, coalesce(sum(lost),0) AS losses,
      sum(scored) AS runsFor, sum(allowed) AS runsAgainst
    FROM sides GROUP BY seasonId, teamId;
`;
