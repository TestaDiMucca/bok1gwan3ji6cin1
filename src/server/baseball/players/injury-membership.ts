import type { DatabaseSync } from 'node:sqlite';

/** Preserve the unserved game count when a player changes the club that advances recovery. */
export function rebasePlayerInjuries(db: DatabaseSync, playerId: string, clubId: string | null) {
  const total = clubId
    ? Number(
        db
          .prepare(
            `SELECT count(*) AS total FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id
    WHERE g.home_team_id=? OR g.away_team_id=?`,
          )
          .get(clubId, clubId)?.total,
      )
    : 0;
  const rows = db
    .prepare(
      `SELECT i.id,i.after_completed+i.games_out-
    (SELECT count(*) FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id WHERE g.home_team_id=i.club_id OR g.away_team_id=i.club_id)
    - (i.originating_game_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM league_game_results r WHERE r.game_id=i.originating_game_id)) AS remaining
    FROM player_injuries i WHERE i.player_id=?`,
    )
    .all(playerId);
  const update = db.prepare(
    'UPDATE player_injuries SET club_id=?,originating_game_id=NULL,after_completed=?,games_out=? WHERE id=?',
  );
  const remove = db.prepare('DELETE FROM player_injuries WHERE id=?');
  for (const row of rows) {
    if (Number(row.remaining) > 0) update.run(clubId, total, row.remaining, row.id);
    else remove.run(row.id);
  }
}

export function detachClubInjuries(db: DatabaseSync, clubId: string) {
  for (const { player_id: playerId } of db
    .prepare('SELECT DISTINCT player_id FROM player_injuries WHERE club_id=?')
    .all(clubId))
    rebasePlayerInjuries(db, String(playerId), null);
}
