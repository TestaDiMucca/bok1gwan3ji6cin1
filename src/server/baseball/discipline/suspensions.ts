import type { DatabaseSync } from 'node:sqlite';
import type { ClubInjury } from '#models/league/league';
import { displayPlayerName } from '#server/baseball/players/display-name';

/** Read current suspensions for the requested public player cards. */
export function suspendedPlayerIds(db: DatabaseSync, ids: readonly string[]) {
  return new Set(
    db
      .prepare(
        `SELECT DISTINCT actor_id FROM discipline_cases WHERE actor_kind='player'
      AND served<games AND actor_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(ids))
      .map((row) => String(row.actor_id)),
  );
}

/** Read public suspended players assigned to a club. */
export function suspendedClubPlayers(db: DatabaseSync, teamId: string): ClubInjury[] {
  return db
    .prepare(
      `SELECT p.player,sum(c.games-c.served) AS remaining FROM discipline_cases c
    JOIN players p ON p.id=c.actor_id JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE c.actor_kind='player' AND c.served<c.games AND m.team_id=? AND p.public_known=1 AND p.retired=0
    GROUP BY p.id ORDER BY p.id`,
    )
    .all(teamId)
    .map((row) => {
      const player = displayPlayerName(JSON.parse(String(row.player)) as ClubInjury);
      return {
        id: player.id,
        firstName: player.firstName,
        lastName: player.lastName,
        name: player.name,
        position: player.position ?? 'P',
        secondaryPositions: player.secondaryPositions,
        gamesRemaining: Number(row.remaining),
      };
    });
}
