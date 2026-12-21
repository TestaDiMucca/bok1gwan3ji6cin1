import { managedPlayer } from './rosters.ts';
import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '#server/infrastructure/storage/database';
import { managedTeam } from '#server/application/management/leagues/clubs';
import { associatePlayer } from '#server/baseball/players/memberships';
import { conflict, object, validateText } from '#server/application/management/errors';
import { draftPlayer, unsignedPlayer } from './player-directory.ts';

/** Setup adds a reserve without changing permanent identity or the starting card. */
export function addSetupPlayer(db: DatabaseSync, teamId: string, input: unknown) {
  const row = object(input);
  return inTransaction(db, () => {
    const team = managedTeam(db, teamId);
    if (team.revision !== row.revision) conflict();
    const league = db.prepare('SELECT class_locked FROM leagues WHERE id=?').get(team.leagueId)!;
    if (league.class_locked) conflict('Player additions are locked after the first game starts.');
    const player =
      row.playerId === undefined
        ? draftPlayer(db, row, team.classification ?? 'sun')
        : unsignedPlayer(db, validateText(row.playerId, 'unsigned player'));
    if (row.playerId !== undefined && player.revision !== row.playerRevision) conflict();
    if (player.retired) conflict('This player has retired.');
    const minimum = player.role === 'batter' ? 9 : 5;
    const slot = Number(
      db
        .prepare(
          'SELECT max(slot) AS slot FROM club_roster WHERE team_id=? AND role=? AND retired=0',
        )
        .get(teamId, player.role)?.slot ?? minimum,
    );
    associatePlayer(db, player.id, teamId, Math.max(minimum, slot) + 1);
    return managedPlayer(db, teamId, player.id);
  });
}
