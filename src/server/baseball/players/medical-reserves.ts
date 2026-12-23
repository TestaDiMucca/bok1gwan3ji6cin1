import type { DatabaseSync } from 'node:sqlite';
import { conflict } from '#server/application/management/errors';
import { unavailableClubPlayers } from '#server/baseball/discipline/unavailable';

export function medicalReserveCount(
  db: DatabaseSync,
  teamId: string,
  role: 'batter' | 'pitcher',
  excluding: readonly string[] = [],
) {
  const omit = excluding.length
    ? `AND r.player_id NOT IN (${excluding.map(() => '?').join(',')})`
    : '';
  return Number(
    db
      .prepare(
        `SELECT count(*) AS count FROM medical_roster_reserves r
       JOIN player_memberships m ON m.player_id=r.player_id AND m.team_id=r.team_id AND m.ended_at IS NULL
         AND m.started_at<=r.created_at
       JOIN players p ON p.id=r.player_id AND p.retired=0
       WHERE r.team_id=? AND r.role=?${omit}`,
      )
      .get(teamId, role, ...excluding)?.count ?? 0,
  );
}

export function registerMedicalReserve(
  db: DatabaseSync,
  input: {
    readonly playerId: string;
    readonly teamId: string;
    readonly role: 'batter' | 'pitcher';
    readonly injuredPlayerId: string;
    readonly operationKey: string;
    readonly now: number;
  },
) {
  const prior = db
    .prepare(
      'SELECT operation_key,team_id,role,injured_player_id FROM medical_roster_reserves WHERE player_id=?',
    )
    .get(input.playerId);
  if (prior) {
    if (
      prior.operation_key === input.operationKey &&
      prior.team_id === input.teamId &&
      prior.role === input.role &&
      prior.injured_player_id === input.injuredPlayerId
    )
      return;
    conflict('This player is already assigned as a medical reserve.');
  }
  const receipt = db
    .prepare(
      `SELECT 1 FROM offseason_repair_receipts WHERE operation_key=? AND player_id=? AND team_id=?
      AND role=? AND outcome IN ('generated','callup','signed') AND payload ->> '$.injuredPlayerId'=?`,
    )
    .get(input.operationKey, input.playerId, input.teamId, input.role, input.injuredPlayerId);
  const injury = unavailableClubPlayers(db, input.teamId).some(
    ({ id }) => id === input.injuredPlayerId,
  );
  const injuredRole = db
    .prepare('SELECT role FROM players WHERE id=?')
    .get(input.injuredPlayerId)?.role;
  const reserveRole = db.prepare('SELECT role FROM players WHERE id=?').get(input.playerId)?.role;
  if (!receipt || !injury || injuredRole !== input.role || reserveRole !== input.role)
    conflict(
      'A reserve requires a currently unavailable player and matching repair authorization.',
    );
  if (
    db
      .prepare(
        `SELECT 1 FROM medical_roster_reserves r JOIN player_memberships m ON m.player_id=r.player_id
     AND m.team_id=r.team_id AND m.ended_at IS NULL WHERE r.team_id=? AND r.injured_player_id=?`,
      )
      .get(input.teamId, input.injuredPlayerId)
  )
    conflict('This unavailable player already has a reserve.');
  db.prepare(
    `INSERT INTO medical_roster_reserves(player_id,team_id,role,injured_player_id,operation_key,created_at)
     VALUES(?,?,?,?,?,?)`,
  ).run(
    input.playerId,
    input.teamId,
    input.role,
    input.injuredPlayerId,
    input.operationKey,
    input.now,
  );
}

export function deactivateMedicalReserve(db: DatabaseSync, playerId: string) {
  db.prepare('DELETE FROM medical_roster_reserves WHERE player_id=?').run(playerId);
}
