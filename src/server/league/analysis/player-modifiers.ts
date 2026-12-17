import type { DatabaseSync } from 'node:sqlite';
import { readClubModifierForm } from './club-modifiers.ts';

/** Read only the player's modifiers from the current club analysis. */
export function readPlayerModifiers(db: DatabaseSync, playerId: string) {
  const club = db
    .prepare(
      `
    SELECT m.team_id AS clubId,s.id AS seasonId FROM player_memberships m
    JOIN season_clubs c ON c.team_id=m.team_id JOIN seasons s ON s.id=c.season_id
    WHERE m.player_id=? AND m.ended_at IS NULL AND s.schedule_published=1
    ORDER BY s.number DESC LIMIT 1
  `,
    )
    .get(playerId);
  return club
    ? (readClubModifierForm(db, String(club.clubId), String(club.seasonId))?.subjects[playerId]
        ?.modifiers ?? [])
    : [];
}
