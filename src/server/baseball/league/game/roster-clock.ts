import type { DatabaseSync } from 'node:sqlite';

export function clubRosterGames(db: DatabaseSync, teamId: string, before?: number) {
  return Number(
    db
      .prepare(
        `SELECT count(*) AS games FROM scheduled_games g
    JOIN league_game_results r ON r.game_id=g.id WHERE g.phase='regular'
      AND (g.home_team_id=? OR g.away_team_id=?) AND (? IS NULL OR r.completed_at<=?)`,
      )
      .get(teamId, teamId, before ?? null, before ?? null)!.games,
  );
}

export function clubRosterClock(db: DatabaseSync, teamId: string) {
  const mode = db
    .prepare(
      `SELECT s.scheduling_mode AS mode FROM season_clubs c
    JOIN seasons s ON s.id=c.season_id WHERE c.team_id=? ORDER BY s.rowid DESC LIMIT 1`,
    )
    .get(teamId)?.mode;
  return { teamId, games: clubRosterGames(db, teamId), accelerated: mode !== 'real-time' };
}
