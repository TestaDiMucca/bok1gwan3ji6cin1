// Each shared game has its own season for the away club.
export const unrolledGameSides = `
  SELECT g.id,g.season_id AS seasonId,g.phase,g.home_team_id AS teamId,
    r.completed_at,g.slate,run.inputs -> '$.fixture.home' AS frozen,
    r.box_score -> '$.home' AS box
  FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
  JOIN league_game_runs run ON run.game_id=g.id
  WHERE r.counts_stats=1 AND NOT EXISTS(SELECT 1 FROM stats_receipts x WHERE x.game_id=g.id)
  UNION ALL
  SELECT g.id,coalesce(g.away_season_id,g.season_id),g.phase,g.away_team_id,
    r.completed_at,g.slate,run.inputs -> '$.fixture.away',r.box_score -> '$.away'
  FROM league_game_results r JOIN scheduled_games g ON g.id=r.game_id
  JOIN league_game_runs run ON run.game_id=g.id
  WHERE r.counts_stats=1 AND NOT EXISTS(SELECT 1 FROM stats_receipts x WHERE x.game_id=g.id)
`;
