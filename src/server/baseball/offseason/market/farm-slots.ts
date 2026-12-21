import type { DatabaseSync } from 'node:sqlite';
import { farmRosterPolicy } from '#data/farm-policy';
import { firstOpenRosterSlot } from '#server/baseball/players/roster-slots';

export function readFarmRoster(db: DatabaseSync, farmId: string) {
  return db
    .prepare(
      `SELECT p.id,p.role,p.player,m.slot,p.public_known,
    (SELECT team_id FROM player_contracts c WHERE c.player_id=p.id AND c.status='active') AS employer
    FROM player_memberships m JOIN players p ON p.id=m.player_id
    WHERE m.team_id=? AND m.ended_at IS NULL ORDER BY m.slot DESC,p.id`,
    )
    .all(farmId);
}

export function farmSlot(
  db: DatabaseSync,
  farmId: string,
  parentId: string,
  role: 'batter' | 'pitcher',
  roster: readonly Record<string, unknown>[],
) {
  const open = firstOpenRosterSlot(db, farmId, role, farmRosterPolicy.targets[role]);
  if (open !== undefined) return { slot: open, placeholder: undefined };
  const placeholder = roster.find(
    (p) =>
      p.role === role &&
      !p.public_known &&
      (!p.employer || p.employer === parentId) &&
      Number(p.slot) <= farmRosterPolicy.targets[role],
  );
  return placeholder ? { slot: Number(placeholder.slot), placeholder } : undefined;
}
