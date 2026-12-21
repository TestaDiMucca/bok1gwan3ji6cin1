import type { DatabaseSync } from 'node:sqlite';

/** A frozen farm game may be waiting for playback before a live run exists. */
export function hasFrozenRoster(db: DatabaseSync, teams: readonly string[]) {
  if (!teams.length) return false;
  const ids = JSON.stringify(teams);
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id
    WHERE r.status='live' AND (g.home_team_id IN (SELECT value FROM json_each(?))
      OR g.away_team_id IN (SELECT value FROM json_each(?)))
    UNION ALL
    SELECT 1 FROM farm_day_teams t JOIN farm_days d ON d.local_date=t.local_date
    WHERE t.team_id IN (SELECT value FROM json_each(?)) AND t.game_id IS NOT NULL
      AND d.status IN ('preparing','playing')
      AND NOT EXISTS(SELECT 1 FROM farm_final_receipts f WHERE f.game_id=t.game_id) LIMIT 1`,
      )
      .get(ids, ids, ids),
  );
}
