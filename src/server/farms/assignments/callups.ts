import { farmStarterRested, effectiveRoleRating } from '#server/farms/decisions/repository';
import { readInjuredList } from '#server/league/workload/injured-list';
import type { FarmMoveInput } from '#models/farms';
import type { DatabaseSync } from 'node:sqlite';
import { farmRosterMoveProblem } from './legality.ts';

export type FarmCallupCandidate = Omit<FarmMoveInput, 'operationKey' | 'reason'> & {
  readonly effectiveRating: number;
};

/** Shared repair and market callup ordering. Legality remains owned by the movement guard. */
export function farmCallupCandidates(
  db: DatabaseSync,
  parentTeamId: string,
  role: 'batter' | 'pitcher',
  slot: number,
  now: number,
  canDonate: (teamId: string) => boolean = () => true,
): FarmCallupCandidate[] {
  const sourceTeams = organizationTeams(db, parentTeamId).filter(
    (teamId) => teamId !== parentTeamId,
  );
  if (!sourceTeams.length) return [];
  const assigned = db
    .prepare(
      `SELECT p.id,p.role,p.revision,m.team_id AS fromTeamId,m.slot,p.player AS profile,
         source.revision AS fromRevision,destination.revision AS toRevision
       FROM players p JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
       JOIN teams source ON source.id=m.team_id JOIN teams destination ON destination.id=?
       WHERE m.team_id IN (${sourceTeams.map(() => '?').join(',')}) AND p.role=? AND p.retired=0
         AND EXISTS(SELECT 1 FROM player_contracts c WHERE c.player_id=p.id AND c.status='active')
       ORDER BY p.id`,
    )
    .all(parentTeamId, ...sourceTeams, role) as Array<{
    id: string;
    role: 'batter' | 'pitcher';
    revision: number;
    fromTeamId: string;
    slot: number;
    profile: string;
    fromRevision: number;
    toRevision: number;
  }>;
  const injured = new Set(
    sourceTeams.flatMap((teamId) => readInjuredList(db, teamId).map(({ id }) => id)),
  );
  return assigned
    .filter(
      ({ id, fromTeamId }) =>
        !injured.has(id) && canDonate(fromTeamId) && farmStarterRested(db, fromTeamId, id, now),
    )
    .map((player) => ({
      playerId: player.id,
      fromTeamId: player.fromTeamId,
      toTeamId: parentTeamId,
      slot,
      expectedPlayerRevision: player.revision,
      expectedFromTeamRevision: player.fromRevision,
      expectedToTeamRevision: player.toRevision,
      effectiveRating: effectiveRoleRating(db, player),
    }))
    .sort((a, b) => b.effectiveRating - a.effectiveRating || a.playerId.localeCompare(b.playerId))
    .filter((candidate) => !farmRosterMoveProblem(db, [candidate], now));
}

function organizationTeams(db: DatabaseSync, parentTeamId: string) {
  return db
    .prepare(
      `WITH RECURSIVE organization(teamId) AS (
         SELECT ? UNION
         SELECT f.farm_team_id FROM club_farm_links f JOIN organization o ON f.parent_team_id=o.teamId
           WHERE f.active=1 OR f.kind='automatic'
         UNION
         SELECT f.parent_team_id FROM club_farm_links f JOIN organization o ON f.farm_team_id=o.teamId
           WHERE f.active=1 OR f.kind='automatic'
       ) SELECT teamId FROM organization ORDER BY teamId`,
    )
    .all(parentTeamId)
    .map(({ teamId }) => String(teamId));
}
