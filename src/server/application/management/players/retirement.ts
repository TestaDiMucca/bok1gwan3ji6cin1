import type { DatabaseSync } from 'node:sqlite';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';
import { managedTeam } from '#server/application/management/leagues/clubs';
import { conflict, object } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { managedPlayer, promoteRosterVacancy, validateActiveRoster } from './rosters.ts';
import { associatePlayer } from '#server/baseball/players/memberships';
import { farmCallupCandidates } from '#server/baseball/farms/assignments/callups';
import { assignFarmPlayer } from '#server/baseball/farms/assignments/movements';
import { effectiveRoleRating, farmStarterRested } from '#server/baseball/farms/decisions/repository';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { ManagementError } from '#errors/custom-errors';
import type { ManagedPlayer } from '#models/management';
import { firstOpenRosterSlot } from '#server/baseball/players/roster-slots';
import { farmRosterPolicy } from '#data/farm-policy';
import { transitionRetiredPlayer } from '#server/baseball/players/time/transitions';

export function requestPlayerRetirement(
  db: DatabaseSync,
  teamId: string,
  playerId: string,
  input: unknown,
  now = Date.now(),
) {
  const body = object(input);
  return inTransaction(db, () => {
    if (managedTeam(db, teamId).revision !== body.revision) conflict();
    const player = managedPlayer(db, teamId, playerId);
    if (player.retired || player.retirementPending)
      conflict('This player is already retired or scheduled to retire.');
    if (!hasFrozenRoster(db, [teamId]) && tryRetireClubPlayer(db, teamId, playerId, now)) return;
    db.prepare(
      'INSERT INTO pending_player_retirements(player_id,team_id,requested_at) VALUES(?,?,?)',
    ).run(playerId, teamId, now);
    db.prepare('UPDATE players SET revision=revision+1 WHERE id=?').run(playerId);
  });
}

export function tryRetireClubPlayer(
  db: DatabaseSync,
  teamId: string,
  playerId: string,
  now: number,
) {
  db.exec('SAVEPOINT retire_player');
  try {
    const filled = retireClubPlayer(db, teamId, playerId, now);
    if (!filled) db.exec('ROLLBACK TO retire_player');
    if (filled) transitionRetiredPlayer(db, playerId, now);
    db.exec('RELEASE retire_player');
    return filled;
  } catch (error) {
    db.exec('ROLLBACK TO retire_player; RELEASE retire_player');
    if (error instanceof ManagementError) return false;
    throw error;
  }
}

function retireClubPlayer(db: DatabaseSync, teamId: string, playerId: string, now: number) {
  const player = managedPlayer(db, teamId, playerId);
  associatePlayer(db, playerId, null, undefined, now);
  db.prepare('UPDATE players SET retired=1,revision=revision+1 WHERE id=?').run(playerId);
  const starter = player.slot <= (player.role === 'batter' ? 9 : 5);
  if (starter && !promoteReserve(db, teamId, player, now)) {
    if (!callupReplacement(db, teamId, player, player.slot, now)) return false;
  } else if (starter) {
    const slot = firstOpenRosterSlot(
      db,
      teamId,
      player.role,
      farmRosterPolicy.targets[player.role],
    );
    if (slot !== undefined) callupReplacement(db, teamId, player, slot, now);
  } else callupReplacement(db, teamId, player, player.slot, now);
  validateActiveRoster(db, teamId);
  return true;
}

function promoteReserve(db: DatabaseSync, team: string, player: ManagedPlayer, now: number) {
  const size = player.role === 'batter' ? 9 : 5;
  const injured = new Set(readInjuredList(db, team).map(({ id }) => id));
  const reserves = db
    .prepare(
      'SELECT id,role,player FROM club_roster WHERE team_id=? AND role=? AND slot>? AND retired=0',
    )
    .all(team, player.role, size)
    .map((row) => ({ id: String(row.id), role: player.role, profile: String(row.player) }))
    .filter(
      ({ id }) =>
        !injured.has(id) && (player.role !== 'pitcher' || farmStarterRested(db, team, id, now)),
    )
    .map((reserve) => ({ ...reserve, rating: effectiveRoleRating(db, reserve) }))
    .sort((a, b) => b.rating - a.rating || a.id.localeCompare(b.id));
  for (const reserve of reserves) {
    if (
      tryVacancyMove(db, () =>
        promoteRosterVacancy(db, team, player.role, player.slot, reserve.id, now),
      )
    )
      return true;
  }
  return false;
}

function callupReplacement(
  db: DatabaseSync,
  team: string,
  player: ManagedPlayer,
  slot: number,
  now: number,
) {
  for (const candidate of farmCallupCandidates(db, team, player.role, slot, now)) {
    if (
      tryVacancyMove(db, () => {
        const {
          playerId,
          fromTeamId,
          toTeamId,
          expectedPlayerRevision,
          expectedFromTeamRevision,
          expectedToTeamRevision,
        } = candidate;
        assignFarmPlayer(
          db,
          {
            playerId,
            fromTeamId,
            toTeamId,
            slot,
            expectedPlayerRevision,
            expectedFromTeamRevision,
            expectedToTeamRevision,
            operationKey: `retirement/${player.id}/${slot}/${candidate.playerId}`,
            reason: 'repair',
          },
          now,
        );
        validateActiveRoster(db, team);
      })
    )
      return true;
  }
  return false;
}

function tryVacancyMove(db: DatabaseSync, move: () => void) {
  db.exec('SAVEPOINT vacancy_move');
  try {
    move();
    db.exec('RELEASE vacancy_move');
    return true;
  } catch (error) {
    db.exec('ROLLBACK TO vacancy_move; RELEASE vacancy_move');
    if (error instanceof ManagementError) return false;
    throw error;
  }
}

/** Retry requests once the club is free and a legal starter is available. */
export function finishPendingPlayerRetirements(db: DatabaseSync, now: number) {
  const pending = db
    .prepare(
      'SELECT player_id,team_id FROM pending_player_retirements ORDER BY requested_at,player_id',
    )
    .all();
  for (const row of pending) {
    const team = String(row.team_id),
      player = String(row.player_id);
    if (hasFrozenRoster(db, [team])) continue;
    if (
      !db
        .prepare(
          'SELECT 1 FROM player_memberships WHERE player_id=? AND team_id=? AND ended_at IS NULL',
        )
        .get(player, team)
    ) {
      db.prepare('DELETE FROM pending_player_retirements WHERE player_id=?').run(player);
      continue;
    }
    const current = managedPlayer(db, team, player);
    if (current.retired || tryRetireClubPlayer(db, team, player, now))
      db.prepare('DELETE FROM pending_player_retirements WHERE player_id=?').run(player);
  }
}
