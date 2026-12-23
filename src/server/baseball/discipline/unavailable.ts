import type { DatabaseSync } from 'node:sqlite';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import type { ClubInjury } from '#models/league/league';
import { displayPlayerName } from '#server/baseball/players/display-name';

/** Read players who cannot participate in the club's next game. */
export function unavailableClubPlayers(db: DatabaseSync, teamId: string): ClubInjury[] {
  const injured = readInjuredList(db, teamId);
  const ids = new Set(injured.map(({ id }) => id));
  const suspended = db
    .prepare(
      `SELECT p.id,p.player,max(c.games-c.served) AS remaining
    FROM discipline_cases c JOIN players p ON p.id=c.actor_id
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE c.actor_kind='player' AND c.served<c.games AND m.team_id=? AND p.retired=0 GROUP BY p.id`,
    )
    .all(teamId);
  return [
    ...injured,
    ...suspended
      .filter(({ id }) => !ids.has(String(id)))
      .map((row) => {
        const { firstName, lastName, name, position, secondaryPositions } = displayPlayerName(
          JSON.parse(String(row.player)) as ClubInjury,
        );
        return {
          id: String(row.id),
          firstName,
          lastName,
          name,
          position: position ?? 'P',
          secondaryPositions,
          gamesRemaining: Number(row.remaining),
        };
      }),
  ];
}
