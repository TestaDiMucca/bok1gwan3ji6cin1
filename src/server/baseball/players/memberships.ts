import { rebasePlayerInjuries } from './injury-membership.ts';
import { rebasePlayerWorkload } from '#server/baseball/league/workload/history/player-history';
import {
  changeMembershipContract,
  type ContractTerms,
} from '#server/baseball/offseason/finance/ledger';
import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '#server/infrastructure/storage/database';
import { conflict, missing } from '#server/application/management/errors';
import { rosterMoveMetadata } from './roster-movement.ts';
import { recordTemporaryEvent } from '#server/world/temporary-events/repository';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';
import { assertPlayerEligible } from './ecosystems.ts';

/** Membership changes keep the person, profile and injury clock intact. Slot legality remains a caller responsibility. */
export function associatePlayer(
  db: DatabaseSync,
  playerId: string,
  teamId: string | null,
  slot?: number,
  now = Date.now(),
  terms?: ContractTerms,
) {
  return changeMembership(db, playerId, teamId, slot, now, terms);
}

/** End a private farm assignment without making the player public. */
export function detachPrivatePlayer(db: DatabaseSync, playerId: string, now: number): void {
  if (!db.isTransaction) return inTransaction(db, () => detachPrivatePlayer(db, playerId, now));
  const person = db.prepare('SELECT public_known FROM players WHERE id=?').get(playerId);
  if (!person || person.public_known) conflict('Only a private player can use this operation.');
  const member = db
    .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
    .get(playerId);
  if (!member) return;
  const teamId = String(member.team_id);
  if (hasFrozenRoster(db, [teamId]))
    conflict('Finish frozen games before changing player assignments.');
  rebasePlayerWorkload(db, playerId, null);
  rebasePlayerInjuries(db, playerId, null);
  db.prepare('UPDATE player_memberships SET ended_at=? WHERE player_id=? AND ended_at IS NULL').run(
    now,
    playerId,
  );
  db.prepare('UPDATE players SET revision=revision+1 WHERE id=?').run(playerId);
  db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?').run(teamId);
}

/** Move an existing guarantee without releasing or signing the player. */
export function assignContractedPlayer(
  db: DatabaseSync,
  playerId: string,
  teamId: string | null,
  slot: number | undefined,
  employerId: string,
  now: number,
) {
  if (!db.isTransaction) throw new Error('Contracted assignments require a transaction.');
  if (
    !db
      .prepare("SELECT 1 FROM player_contracts WHERE player_id=? AND team_id=? AND status='active'")
      .get(playerId, employerId)
  )
    conflict('The player no longer belongs to this employer.');
  return changeMembership(db, playerId, teamId, slot, now, undefined, employerId);
}

function changeMembership(
  db: DatabaseSync,
  playerId: string,
  teamId: string | null,
  slot: number | undefined,
  now: number,
  terms?: ContractTerms,
  employerId?: string,
) {
  const change = () => {
    const player = db.prepare('SELECT role,retired FROM players WHERE id=?').get(playerId);
    if (!player) missing('Player not found.');
    if (player.retired && teamId) conflict('This player has retired.');
    if (teamId) assertPlayerEligible(db, playerId, teamId);
    if (teamId && (!Number.isSafeInteger(slot) || slot! < 1))
      conflict('Choose a valid roster slot.');
    const previous = db
      .prepare(
        'SELECT team_id,role,slot FROM player_memberships WHERE player_id=? AND ended_at IS NULL',
      )
      .get(playerId);
    const previousTeam = previous?.team_id ?? null;
    if (previousTeam === teamId) return;
    if (
      db
        .prepare(
          "SELECT 1 FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id WHERE r.status='live' AND (g.home_team_id IN (?,?) OR g.away_team_id IN (?,?)) LIMIT 1",
        )
        .get(previousTeam, teamId, previousTeam, teamId)
    )
      conflict('Finish the current games before changing club membership.');
    if (!employerId)
      changeMembershipContract(db, playerId, terms?.contractTeamId ?? teamId, now, terms);
    rebasePlayerWorkload(db, playerId, teamId);
    rebasePlayerInjuries(db, playerId, teamId);
    if (previousTeam)
      db.prepare('DELETE FROM medical_roster_reserves WHERE player_id=? AND team_id=?').run(
        playerId,
        previousTeam,
      );
    db.prepare(
      'UPDATE player_memberships SET ended_at=? WHERE player_id=? AND ended_at IS NULL',
    ).run(now, playerId);
    if (teamId)
      db.prepare(
        'INSERT INTO player_memberships(player_id,team_id,role,slot,started_at) VALUES(?,?,?,?,?)',
      ).run(playerId, teamId, player.role, slot!, now);
    recordMembershipRosterMove(db, playerId, player.role, previous, teamId, slot!, now);
    db.prepare(
      `UPDATE players SET revision=revision+1,public_known=CASE WHEN ? IS NULL OR EXISTS(
        SELECT 1 FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
        WHERE t.id=? AND l.competition_kind='ordinary'
      ) THEN 1 ELSE public_known END WHERE id=?`,
    ).run(teamId, teamId, playerId);
    if (employerId && teamId === employerId)
      db.prepare('UPDATE players SET public_known=1 WHERE id=?').run(playerId);
    db.prepare('UPDATE teams SET revision=revision+1 WHERE id IN (?,?)').run(previousTeam, teamId);
  };
  return db.isTransaction ? change() : inTransaction(db, change);
}

function recordMembershipRosterMove(
  database: DatabaseSync,
  playerId: string,
  role: unknown,
  previous: Record<string, unknown> | undefined,
  teamId: string | null,
  slot: number,
  now: number,
) {
  if (!previous || typeof previous.team_id !== 'string' || !teamId) return;
  if (role !== 'batter' && role !== 'pitcher')
    throw new Error(`Invalid roster role for player ${playerId}.`);
  const metadata = rosterMoveMetadata(role, Number(previous.slot), slot);
  if (!metadata) return;
  recordTemporaryEvent(
    database,
    {
      ownerType: 'team',
      ownerId: teamId,
      subjectType: 'player',
      subjectId: playerId,
      eventType: 'roster-move',
      metadata,
    },
    now,
  );
}
