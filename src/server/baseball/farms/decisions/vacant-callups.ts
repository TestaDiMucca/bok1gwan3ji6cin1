import type { DatabaseSync } from 'node:sqlite';
import type { FarmMoveInput } from '#models/farms';
import { assignFarmPlayer } from '#server/baseball/farms/assignments/movements';
import { farmRosterMoveProblem } from '#server/baseball/farms/assignments/legality';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { vacantReserveSlot } from './reserve-callups.ts';

/** Fill an actual opening through the same assignment and coverage checks as a swap. */
export function callupVacantFarm(
  db: DatabaseSync,
  parent: string,
  farm: string,
  source: string,
  phase: 'prepare' | 'final',
  now: number,
  injuryOnly: boolean,
  rested: (team: string, player: string) => boolean,
  rating: (player: { id: string; role: 'batter' | 'pitcher'; profile: string }) => number,
) {
  if (injuryOnly) return false;
  const injured = new Set(readInjuredList(db, farm).map(({ id }) => id));
  const slots = {
    batter: vacantReserveSlot(db, parent, 'batter', true),
    pitcher: vacantReserveSlot(db, parent, 'pitcher', true),
  };
  if (slots.batter === undefined && slots.pitcher === undefined) return false;
  const players = db
    .prepare(
      `SELECT p.id,p.role,p.player AS profile,p.revision FROM player_memberships m
    JOIN players p ON p.id=m.player_id WHERE m.team_id=? AND m.ended_at IS NULL AND p.retired=0`,
    )
    .all(farm)
    .map((p) => ({
      id: String(p.id),
      role: p.role as 'batter' | 'pitcher',
      profile: String(p.profile),
      revision: Number(p.revision),
    }))
    .filter(
      (p) =>
        slots[p.role] !== undefined &&
        !injured.has(p.id) &&
        (p.role !== 'pitcher' || rested(farm, p.id)),
    )
    .map((p) => ({ ...p, value: rating(p) }))
    .sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));
  const revision = db.prepare('SELECT revision FROM teams WHERE id=?');
  for (const player of players) {
    const input: FarmMoveInput = {
      operationKey: `farm-vacancy:${parent}:${source}:${phase}`,
      playerId: player.id,
      fromTeamId: farm,
      toTeamId: parent,
      slot: slots[player.role]!,
      expectedPlayerRevision: player.revision,
      expectedFromTeamRevision: Number(revision.get(farm)!.revision),
      expectedToTeamRevision: Number(revision.get(parent)!.revision),
      reason: 'callup',
    };
    if (farmRosterMoveProblem(db, [input], now)) continue;
    assignFarmPlayer(db, input, now);
    db.prepare(
      `INSERT INTO farm_decision_receipts(parent_team_id,source_game_id,phase,cutoff,outcome,completed_at,payload)
      VALUES(?,?,?,NULL,'moved',?,?)`,
    ).run(
      parent,
      source,
      phase,
      now,
      JSON.stringify({ kind: 'callup', farmPlayerId: player.id, farmTeamId: farm }),
    );
    return true;
  }
  return false;
}
