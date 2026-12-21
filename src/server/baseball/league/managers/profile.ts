import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { ManagerProfile, ManagerRecord, ManagerSeasonStats } from '#models/league/manager';
import { managerIdentity, readSeasonManager } from './assignments.ts';
import { disciplineHistory } from '#server/baseball/discipline/history';

const empty: ManagerRecord = {
  games: 0,
  wins: 0,
  losses: 0,
  lineupChanges: 0,
  rotationChanges: 0,
  tacticalMoves: 0,
  mandatoryChanges: 0,
};

const managerRecordsSql = `SELECT phase, games,wins,losses,lineup_changes AS lineupChanges, rotation_changes AS rotationChanges,
 tactical_moves AS tacticalMoves,mandatory_changes AS mandatoryChanges
 FROM manager_stats WHERE season_id=? AND team_id=? AND manager_id=?`;

function managerSeasonStats(
  records: StatementSync,
  seasonId: string,
  clubId: string,
  managerId: string,
): ManagerSeasonStats {
  const stats = records.all(seasonId, clubId, managerId) as unknown as (ManagerRecord & {
    phase: 'regular' | 'postseason';
  })[];
  const find = (phase: 'regular' | 'postseason') =>
    stats.find((record) => record.phase === phase) ?? { ...empty, available: false };
  return { regular: find('regular'), postseason: find('postseason') };
}

export function readManagerSeasonStats(
  db: DatabaseSync,
  seasonId: string,
  clubId: string,
): ManagerSeasonStats {
  const manager = readSeasonManager(db, seasonId, clubId);
  return managerSeasonStats(db.prepare(managerRecordsSql), seasonId, clubId, manager?.id ?? '');
}

export function readActingManagerStats(
  db: DatabaseSync,
  season: string,
  team: string,
  id: string,
  coach: boolean,
): ManagerSeasonStats {
  if (!coach) return managerSeasonStats(db.prepare(managerRecordsSql), season, team, id);
  const stats = {
    regular: { ...empty, available: false },
    postseason: { ...empty, available: false },
  };
  const rows = db
    .prepare(
      `SELECT g.phase,d.winner,c.side,c.moves FROM coach_game_credits c
    JOIN scheduled_games g ON g.id=c.game_id JOIN decided_league_games d ON d.game_id=g.id
    WHERE c.coach_id=? AND ((g.season_id=? AND g.home_team_id=? AND c.side='home') OR
      (coalesce(g.away_season_id,g.season_id)=? AND g.away_team_id=? AND c.side='away'))`,
    )
    .all(id, season, team, season, team);
  for (const row of rows) {
    const phase = row.phase as 'regular' | 'postseason';
    const current = stats[phase];
    const moves = JSON.parse(String(row.moves)) as ManagerRecord;
    current.available = true;
    current.games++;
    if (row.winner === row.side) current.wins++;
    else current.losses++;
    for (const key of [
      'lineupChanges',
      'rotationChanges',
      'tacticalMoves',
      'mandatoryChanges',
    ] as const)
      current[key] += moves[key] ?? 0;
  }
  return stats;
}

export function readManagerProfile(db: DatabaseSync, id: string): ManagerProfile | undefined {
  const row = db
    .prepare(
      'SELECT id,name,portrait,quirks,traits,revision,age_lines AS ageLines FROM managers WHERE id=?',
    )
    .get(id) as Parameters<typeof managerIdentity>[0] | undefined;
  if (!row) return undefined;
  const affiliation = db
    .prepare(
      `SELECT t.id AS teamId,t.name AS teamName,l.id AS leagueId,l.name AS leagueName
    FROM (SELECT season_id,team_id,manager_id FROM season_managers
      UNION SELECT season_id,team_id,acting_id FROM discipline_interims WHERE acting_kind='manager') a
    JOIN seasons s ON s.id=a.season_id JOIN teams t ON t.id=a.team_id
    JOIN leagues l ON l.id=s.league_id LEFT JOIN season_playoffs p ON p.season_id=s.id
    WHERE a.manager_id=? AND s.schedule_published=1 AND p.champion_team_id IS NULL
      AND s.number=(SELECT max(current.number) FROM seasons current WHERE current.league_id=s.league_id AND current.schedule_published=1)
    ORDER BY s.number DESC LIMIT 1`,
    )
    .get(id);
  const assigned = db
    .prepare(
      `SELECT a.season_id AS seasonId,s.number AS season,s.league_id AS leagueId,
    t.id AS clubId,t.name AS clubName
    FROM (SELECT season_id,team_id,manager_id FROM season_managers
      UNION SELECT season_id,team_id,manager_id FROM manager_stats
      UNION SELECT season_id,team_id,acting_id FROM discipline_interims WHERE acting_kind='manager') a
    JOIN seasons s ON s.id=a.season_id JOIN teams t ON t.id=a.team_id
    WHERE a.manager_id=? AND s.schedule_published=1 ORDER BY s.number DESC`,
    )
    .all(id) as unknown as (Omit<
    ManagerProfile['assignments'][number],
    'regular' | 'postseason'
  > & { seasonId: string })[];
  const records = db.prepare(managerRecordsSql);
  const source = db
    .prepare(
      `SELECT p.id,json_extract(p.player,'$.name') AS name FROM managers m
    JOIN players p ON p.id=m.source_player_id AND p.public_known=1 WHERE m.id=?`,
    )
    .get(id);
  const identity = managerIdentity(row);
  return {
    ...identity,
    quirks: identity.quirks?.filter(({ key }) => key !== 'signCoordinator'),
    disciplineHistory: disciplineHistory(db, 'manager', id),
    ...(source && { sourcePlayer: { id: String(source.id), name: String(source.name) } }),
    ...(affiliation && {
      team: { id: String(affiliation.teamId), name: String(affiliation.teamName) },
      league: { id: String(affiliation.leagueId), name: String(affiliation.leagueName) },
    }),
    assignments: assigned.map(({ seasonId, ...assignment }) => {
      return {
        ...assignment,
        ...managerSeasonStats(records, seasonId, assignment.clubId, id),
      };
    }),
  };
}
