import type { DatabaseSync } from 'node:sqlite';
import { readClubModifierForm } from './club-modifiers.ts';

/** Read only the player's modifiers from the current club analysis. */
export function readPlayerModifiers(db: DatabaseSync, playerId: string) {
  return readPlayerModifierList(db, [playerId])[playerId];
}

export function readPlayerModifierList(db: DatabaseSync, playerIds: readonly string[]) {
  const clubs = db
    .prepare(
      `
    SELECT m.player_id AS playerId,m.team_id AS clubId,s.id AS seasonId FROM player_memberships m
    JOIN season_clubs c ON c.team_id=m.team_id JOIN seasons s ON s.id=c.season_id
    WHERE m.player_id IN (SELECT value FROM json_each(?)) AND m.ended_at IS NULL AND s.schedule_published=1
    ORDER BY s.number DESC
  `,
    )
    .all(JSON.stringify(playerIds));
  const forms = new Map<string, ReturnType<typeof readClubModifierForm>>();
  const modifiers = new Map<string, ReturnType<typeof readClubModifierForm>>();
  for (const club of clubs) {
    const playerId = String(club.playerId);
    if (modifiers.has(playerId)) continue;
    const clubId = String(club.clubId);
    const seasonId = String(club.seasonId);
    const key = JSON.stringify([clubId, seasonId]);
    if (!forms.has(key)) forms.set(key, readClubModifierForm(db, clubId, seasonId));
    modifiers.set(playerId, forms.get(key));
  }
  return Object.fromEntries(
    playerIds.map((id) => [id, modifiers.get(id)?.subjects[id]?.modifiers ?? []]),
  );
}
