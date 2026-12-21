import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { farmCallupCandidates } from '#server/baseball/farms/assignments/callups';
import { firstOpenRosterSlot } from '#server/baseball/players/roster-slots';
import { assignFarmPlayer } from '#server/baseball/farms/assignments/movements';
import type { TickWindow } from './models.ts';
import type { DatabaseSync } from 'node:sqlite';
import { ManagementError } from '#errors/custom-errors';

/** Fills legal organization vacancies before the outside market freezes its roster needs. */
export function assignOrganizationDepth(
  db: DatabaseSync,
  tick: number,
  windows: readonly TickWindow[],
  roots: ReadonlyMap<string, string>,
  now: number,
) {
  const marketTeams = [
    ...new Set(
      windows
        .filter(({ phase }) => phase === 'market')
        .flatMap(({ season_id }) =>
          db
            .prepare(
              `SELECT sc.team_id AS teamId FROM season_clubs sc JOIN club_budgets b ON b.team_id=sc.team_id
               WHERE sc.season_id=? AND b.closed_reason IS NULL ORDER BY sc.team_id`,
            )
            .all(season_id)
            .map(({ teamId }) => String(teamId)),
        ),
    ),
  ];
  if (!marketTeams.length) return;
  const marketTeamSet = new Set(marketTeams);
  const renewingRoots = new Set(
    windows
      .filter(({ phase }) => phase === 'renewing')
      .flatMap(({ season_id }) =>
        db
          .prepare('SELECT team_id AS teamId FROM season_clubs WHERE season_id=?')
          .all(season_id)
          .map(({ teamId }) => roots.get(String(teamId)) ?? String(teamId)),
      ),
  );
  const byRoot = new Map<string, string[]>();
  for (const teamId of marketTeams) {
    const rootId = roots.get(teamId) ?? teamId;
    const clubs = byRoot.get(rootId) ?? [];
    clubs.push(teamId);
    byRoot.set(rootId, clubs);
  }

  for (const [rootId, clubs] of [...byRoot].sort(([a], [b]) => a.localeCompare(b))) {
    if (renewingRoots.has(rootId)) continue;
    for (const role of ['batter', 'pitcher'] as const) {
      while (true) {
        const needs = clubs
          .map((teamId) => ({ teamId, deficit: rosterDeficit(db, teamId, role) }))
          .filter(({ deficit }) => deficit > 0)
          .sort((a, b) => b.deficit - a.deficit || a.teamId.localeCompare(b.teamId));
        const moved = needs.some(({ teamId }) =>
          fillVacancy(db, tick, rootId, teamId, role, marketTeamSet, now),
        );
        if (!moved) break;
      }
    }
  }
}

function fillVacancy(
  db: DatabaseSync,
  tick: number,
  rootId: string,
  teamId: string,
  role: 'batter' | 'pitcher',
  marketTeams: ReadonlySet<string>,
  now: number,
) {
  const slot = firstOpenRosterSlot(db, teamId, role, target(role));
  if (slot === undefined) return false;
  const candidates = farmCallupCandidates(
    db,
    teamId,
    role,
    slot,
    now,
    (source) => !marketTeams.has(source) || rosterCount(db, source, role) > target(role),
  );
  for (const candidate of candidates) {
    db.exec('SAVEPOINT market_depth_move');
    try {
      assignFarmPlayer(
        db,
        {
          playerId: candidate.playerId,
          fromTeamId: candidate.fromTeamId,
          toTeamId: teamId,
          slot,
          expectedPlayerRevision: candidate.expectedPlayerRevision,
          expectedFromTeamRevision: candidate.expectedFromTeamRevision,
          expectedToTeamRevision: candidate.expectedToTeamRevision,
          operationKey: `market-depth/${tick}/${rootId}/${teamId}/${role}/${slot}/${candidate.playerId}`,
          reason: 'callup',
        },
        now,
      );
      db.exec('RELEASE market_depth_move');
      return true;
    } catch (error) {
      db.exec('ROLLBACK TO market_depth_move; RELEASE market_depth_move');
      if (!(error instanceof ManagementError)) throw error;
    }
  }
  return false;
}

function rosterDeficit(db: DatabaseSync, teamId: string, role: 'batter' | 'pitcher') {
  return Math.max(0, target(role) - rosterCount(db, teamId, role));
}

function rosterCount(db: DatabaseSync, teamId: string, role: 'batter' | 'pitcher') {
  return Number(
    db
      .prepare(
        `SELECT count(*) AS count FROM player_memberships m JOIN players p ON p.id=m.player_id
         WHERE m.team_id=? AND m.role=? AND m.ended_at IS NULL AND p.retired=0`,
      )
      .get(teamId, role)?.count ?? 0,
  );
}

function target(role: 'batter' | 'pitcher') {
  return initialFinancialPolicy.rosterTargets[role];
}
