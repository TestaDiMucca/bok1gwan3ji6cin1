import type { DatabaseSync } from 'node:sqlite';
import type { FarmMoveInput } from '#models/farms';
import { farmRosterPolicy } from '#data/farm-policy';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { assignFarmPlayer } from '#server/baseball/farms/assignments/movements';
import { farmRosterMoveProblem } from '#server/baseball/farms/assignments/legality';

/** Inactive reserves can fill a legal vacancy, but cannot receive a new demotion. */
export function callupInactiveReserve(
  db: DatabaseSync,
  parentTeamId: string,
  sourceGameId: string,
  phase: 'prepare' | 'final',
  now: number,
  rested: (teamId: string, playerId: string) => boolean,
) {
  const reserve = db
    .prepare(
      `SELECT farm_team_id AS id FROM club_farm_links
     WHERE parent_team_id=? AND kind='automatic' AND active=0`,
    )
    .get(parentTeamId)?.id;
  if (typeof reserve !== 'string') return false;
  const injured = new Set(readInjuredList(db, reserve).map(({ id }) => id));
  const players = db
    .prepare(
      `SELECT p.id,p.role,p.revision FROM player_memberships m JOIN players p ON p.id=m.player_id
     WHERE m.team_id=? AND m.ended_at IS NULL AND p.retired=0 ORDER BY m.slot,p.id`,
    )
    .all(reserve);
  const revisions = db.prepare('SELECT revision FROM teams WHERE id=?');
  for (const person of players) {
    if (injured.has(String(person.id))) continue;
    const role = person.role as 'batter' | 'pitcher';
    if (role === 'pitcher' && !rested(reserve, String(person.id))) continue;
    const slot = vacantReserveSlot(db, parentTeamId, role);
    if (slot === undefined) continue;
    const input: FarmMoveInput = {
      operationKey: `farm-reserve:${parentTeamId}:${sourceGameId}:${phase}`,
      playerId: String(person.id),
      fromTeamId: reserve,
      toTeamId: parentTeamId,
      slot,
      expectedPlayerRevision: Number(person.revision),
      expectedFromTeamRevision: Number(revisions.get(reserve)?.revision),
      expectedToTeamRevision: Number(revisions.get(parentTeamId)?.revision),
      reason: 'repair',
    };
    if (farmRosterMoveProblem(db, [input], now)) continue;
    assignFarmPlayer(db, input, now);
    db.prepare(
      `INSERT INTO farm_decision_receipts(parent_team_id,source_game_id,phase,cutoff,outcome,completed_at,payload)
       VALUES(?,?,?,NULL,'moved',?,?) ON CONFLICT(parent_team_id,source_game_id,phase)
       DO UPDATE SET outcome=excluded.outcome,completed_at=excluded.completed_at,payload=excluded.payload`,
    ).run(
      parentTeamId,
      sourceGameId,
      phase,
      now,
      JSON.stringify({ kind: 'callup', farmPlayerId: input.playerId, farmTeamId: reserve }),
    );
    return true;
  }
  return false;
}

export function vacantReserveSlot(
  db: DatabaseSync,
  teamId: string,
  role: 'batter' | 'pitcher',
  includeStarters = false,
) {
  const occupied = new Set(
    db
      .prepare(
        'SELECT slot FROM player_memberships WHERE team_id=? AND role=? AND ended_at IS NULL',
      )
      .all(teamId, role)
      .map(({ slot }) => Number(slot)),
  );
  for (let slot = role === 'batter' ? 10 : 6; slot <= farmRosterPolicy.targets[role]; slot++)
    if (!occupied.has(slot)) return slot;
  if (includeStarters)
    for (let slot = 1; slot <= (role === 'batter' ? 9 : 5); slot++)
      if (!occupied.has(slot)) return slot;
  return undefined;
}
