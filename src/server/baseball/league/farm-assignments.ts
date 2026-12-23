import type { DatabaseSync } from 'node:sqlite';
import type { LeagueBatter, LeaguePitcher, LeagueTeamDetail } from '#models/league/league';
import { displayPlayerName } from '#server/baseball/players/display-name';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { suspendedClubPlayers } from '#server/baseball/discipline/suspensions';

export function readTeamRosterHealth(db: DatabaseSync, teamId: string, historical: boolean) {
  if (historical)
    return {
      farmAssignments: undefined,
      injuredList: [],
      suspendedList: [],
      suspendedIds: new Set<string>(),
    };
  const farm = readFarmAssignments(db, teamId);
  const injuredList = [...readInjuredList(db, teamId), ...farm.injuries];
  const injured = new Set(injuredList.map(({ id }) => id));
  const farmId = db
    .prepare('SELECT farm_team_id FROM club_farm_links WHERE parent_team_id=? AND active=1')
    .get(teamId)?.farm_team_id;
  const suspendedPlayers = [
    ...suspendedClubPlayers(db, teamId),
    ...(farmId ? suspendedClubPlayers(db, String(farmId)) : []),
  ];
  const suspended = new Set(suspendedPlayers.map(({ id }) => id));
  const suspendedList = suspendedPlayers.filter(({ id }) => !injured.has(id));
  return {
    farmAssignments: farm.assignments.filter(({ player }) => !suspended.has(player.id)),
    injuredList,
    suspendedList,
    suspendedIds: suspended,
  };
}

export function readFarmAssignments(
  db: DatabaseSync,
  teamId: string,
): {
  assignments: NonNullable<LeagueTeamDetail['farmAssignments']>;
  injuries: NonNullable<LeagueTeamDetail['injuredList']>;
} {
  const farm = db
    .prepare('SELECT farm_team_id FROM club_farm_links WHERE parent_team_id=? AND active=1')
    .get(teamId);
  if (!farm) return { assignments: [], injuries: [] };
  const injured = new Map(
    readInjuredList(db, String(farm.farm_team_id), true).map((player) => [player.id, player]),
  );
  const rows = db
    .prepare(
      `
    SELECT p.id,p.role,p.player FROM club_farm_links f
    JOIN player_memberships m ON m.team_id=f.farm_team_id AND m.ended_at IS NULL
    JOIN players p ON p.id=m.player_id AND p.public_known=1 AND p.retired=0
    WHERE f.parent_team_id=? AND f.active=1 ORDER BY p.role,m.slot,p.id
  `,
    )
    .all(teamId);
  const healthy = rows.filter((row) => !injured.has(String(row.id)));
  const injuries = rows.flatMap((row) => {
    const injury = injured.get(String(row.id));
    return injury ? [injury] : [];
  });
  const assignments = healthy.map((row) =>
    row.role === 'pitcher'
      ? {
          role: 'pitcher' as const,
          player: displayPlayerName(JSON.parse(String(row.player)) as LeaguePitcher),
        }
      : {
          role: 'batter' as const,
          player: displayPlayerName(JSON.parse(String(row.player)) as LeagueBatter),
        },
  );
  return { assignments, injuries };
}
