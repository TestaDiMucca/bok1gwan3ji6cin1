import type { DatabaseSync } from 'node:sqlite';

/** Find the lowest unoccupied slot within the role's legal roster range. */
export function firstOpenRosterSlot(
  db: DatabaseSync,
  teamId: string,
  role: 'batter' | 'pitcher',
  limit: number,
) {
  const occupied = new Set(
    db
      .prepare(
        'SELECT slot FROM player_memberships WHERE team_id=? AND role=? AND ended_at IS NULL',
      )
      .all(teamId, role)
      .map(({ slot }) => Number(slot)),
  );
  return Array.from({ length: limit }, (_, index) => index + 1).find(
    (slot) => !occupied.has(slot),
  );
}
