import type { DatabaseSync } from 'node:sqlite';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { managedTeam } from '#server/application/management/leagues/clubs';
import { missing } from '#server/application/management/errors';
import { swapFarmPlayers } from './assignments/movements.ts';
import { farmStarterRested } from './decisions/repository.ts';
import { rosterSeasonSummaries } from '#server/baseball/league/stats/roster-summary';

interface RosterRow {
  id: string;
  publicKnown: number;
  name: string;
  role: 'batter' | 'pitcher';
  position: string;
  slot: number;
  revision: number;
  employerId: string | null;
  employerName: string | null;
}

export function readTeamFarms(db: DatabaseSync, teamId: string) {
  const team = managedTeam(db, teamId);
  const links = db
    .prepare(
      `SELECT f.parent_team_id AS parentId,f.farm_team_id AS farmId,f.kind,f.active,
         parent.name AS parentName,parent.logo_id AS parentLogoId,
         parent.primary_color AS parentPrimaryColor,parent.secondary_color AS parentSecondaryColor,
         farm.name AS farmName,p.status,p.completed_players AS completedPlayers,
         p.required_players AS requiredPlayers,p.blocked_reason AS blockedReason
       FROM club_farm_links f JOIN teams parent ON parent.id=f.parent_team_id
       JOIN teams farm ON farm.id=f.farm_team_id
       LEFT JOIN farm_provisioning p ON p.parent_team_id=f.parent_team_id
       WHERE (f.parent_team_id=? OR f.farm_team_id=?) ORDER BY f.active DESC,f.parent_team_id`,
    )
    .all(teamId, teamId) as Record<string, unknown>[];
  return {
    teamId,
    revision: team.revision,
    links: links.map((link) => {
      const parentId = String(link.parentId);
      const farmId = String(link.farmId);
      const parentRoster = readRoster(db, parentId);
      const farmRoster = readRoster(db, farmId);
      const latest = db
        .prepare(
          `SELECT payload,completed_at AS completedAt FROM farm_decision_receipts
           WHERE parent_team_id=? AND outcome='moved' ORDER BY completed_at DESC LIMIT 1`,
        )
        .get(parentId) as { payload: string; completedAt: number } | undefined;
      const decision = latest
        ? (JSON.parse(latest.payload) as {
            kind?: string;
            parentPlayerId?: string;
            farmPlayerId?: string;
          } | null)
        : null;
      const decisionNames = new Map(
        db
          .prepare(
            "SELECT id,player ->> '$.name' AS name FROM players WHERE id IN (SELECT value FROM json_each(?))",
          )
          .all(JSON.stringify([decision?.parentPlayerId, decision?.farmPlayerId]))
          .map((row) => [String(row.id), String(row.name)]),
      );
      return {
        parentId: String(link.parentId),
        parentName: String(link.parentName),
        parentLogoId: link.parentLogoId == null ? null : String(link.parentLogoId),
        parentPrimaryColor: String(link.parentPrimaryColor),
        parentSecondaryColor: String(link.parentSecondaryColor),
        farmId: String(link.farmId),
        farmName: String(link.farmName),
        kind: String(link.kind),
        active: Boolean(link.active),
        status: link.status == null ? undefined : String(link.status),
        completedPlayers: Number(link.completedPlayers ?? 0),
        requiredPlayers: Number(link.requiredPlayers ?? 0),
        blockedReason: link.blockedReason == null ? undefined : String(link.blockedReason),
        parentRoster,
        farmRoster,
        latestDecision: decision?.kind
          ? {
              kind: decision.kind,
              parentPlayer: decisionNames.get(decision.parentPlayerId ?? '') ?? '',
              farmPlayer: decisionNames.get(decision.farmPlayerId ?? '') ?? '',
              at: Number(latest?.completedAt),
            }
          : undefined,
      };
    }),
  };
}

function readRoster(db: DatabaseSync, teamId: string) {
  const seasonId = db
    .prepare(
      `SELECT s.id FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       JOIN seasons s ON s.league_id=l.id WHERE t.id=? ORDER BY s.number DESC LIMIT 1`,
    )
    .get(teamId)?.id as string | undefined;
  const rows = db
    .prepare(
      `SELECT p.id,p.player ->> '$.name' AS name,p.role,
        p.public_known AS publicKnown,CASE WHEN p.role='pitcher' THEN 'P' ELSE coalesce(p.player ->> '$.position','') END AS position,
        m.slot,p.revision,c.team_id AS employerId,e.name AS employerName
       FROM player_memberships m JOIN players p ON p.id=m.player_id
       LEFT JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
       LEFT JOIN teams e ON e.id=c.team_id
       WHERE m.team_id=? AND m.ended_at IS NULL ORDER BY m.role,m.slot,p.id`,
    )
    .all(teamId);
  const seasonStats = seasonId
    ? rosterSeasonSummaries(
        db,
        seasonId,
        rows.map((row) => String(row.id)),
      )
    : new Map();
  return rows.map((row) => {
    const value = row as unknown as RosterRow;
    const stats = seasonStats.get(value.id);
    return {
      id: value.id,
      publicKnown: Boolean(value.publicKnown),
      name: value.name,
      role: value.role,
      position: value.position,
      slot: Number(value.slot),
      revision: Number(value.revision),
      employerId: value.employerId,
      employerName: value.employerName,
      batting: stats?.batting ?? null,
      pitching: stats?.pitching ?? null,
    };
  });
}

export function overrideFarmSwap(
  db: DatabaseSync,
  input: {
    parentTeamId: string;
    farmTeamId: string;
    parentPlayerId: string;
    farmPlayerId: string;
    operationKey: string;
    now: number;
  },
) {
  const { parentTeamId, farmTeamId, parentPlayerId, farmPlayerId, operationKey, now } = input;
  const linked = db
    .prepare(`SELECT 1 FROM club_farm_links WHERE active=1 AND parent_team_id=? AND farm_team_id=?`)
    .get(parentTeamId, farmTeamId);
  if (!linked) missing('The active farm link was not found.');
  const parent = readMovePlayer(db, parentTeamId, parentPlayerId);
  const farm = readMovePlayer(db, farmTeamId, farmPlayerId);
  if (parent.role !== farm.role || parent.position !== farm.position)
    missing('Choose players with the same role and position.');
  const injured = new Set([
    ...readInjuredList(db, parentTeamId).map(({ id }) => id),
    ...readInjuredList(db, farmTeamId).map(({ id }) => id),
  ]);
  if (injured.has(parentPlayerId) || injured.has(farmPlayerId))
    missing('Injured players cannot change assignment.');
  if (
    parent.pitcher &&
    parent.slot <= 5 &&
    !farmStarterRested(db, parentTeamId, parentPlayerId, now)
  )
    missing('The parent pitcher is not rested.');
  if (farm.pitcher && farm.slot <= 5 && !farmStarterRested(db, farmTeamId, farmPlayerId, now))
    missing('The farm pitcher is not rested.');
  return swapFarmPlayers(
    db,
    operationKey,
    {
      playerId: parentPlayerId,
      fromTeamId: parentTeamId,
      toTeamId: farmTeamId,
      slot: farm.slot,
      expectedPlayerRevision: parent.revision,
      expectedFromTeamRevision: parent.teamRevision,
      expectedToTeamRevision: farm.teamRevision,
      reason: 'demotion',
    },
    {
      playerId: farmPlayerId,
      fromTeamId: farmTeamId,
      toTeamId: parentTeamId,
      slot: parent.slot,
      expectedPlayerRevision: farm.revision,
      expectedFromTeamRevision: farm.teamRevision,
      expectedToTeamRevision: parent.teamRevision,
      reason: 'override',
    },
    now,
  );
}

function readMovePlayer(db: DatabaseSync, teamId: string, playerId: string) {
  const row = db
    .prepare(
      `SELECT p.role,p.revision,p.player AS profile,m.slot,
         CASE WHEN p.role='pitcher' THEN 'P' ELSE coalesce(p.player ->> '$.position','') END AS position,
         t.revision AS teamRevision FROM player_memberships m JOIN players p ON p.id=m.player_id
       JOIN teams t ON t.id=m.team_id
       WHERE m.team_id=? AND m.player_id=? AND m.ended_at IS NULL`,
    )
    .get(teamId, playerId);
  if (!row) missing('The player is no longer assigned to this club.');
  return {
    role: String(row.role),
    pitcher:
      String(row.role) === 'pitcher' ||
      (JSON.parse(String(row.profile)) as { twoWay?: { role?: string } }).twoWay?.role ===
        'pitcher',
    position: String(row.position),
    revision: Number(row.revision),
    slot: Number(row.slot),
    teamRevision: Number(row.teamRevision),
  };
}
