import type { DatabaseSync } from 'node:sqlite';
import type { ManagerProfile, ManagerRecord } from '#models/league/manager';
import { managerIdentity } from './assignments.ts';

const empty: ManagerRecord = {
  games: 0,
  wins: 0,
  losses: 0,
  openingChanges: 0,
  tacticalMoves: 0,
  substitutions: 0,
  mandatoryChanges: 0,
};

export function readManagerProfile(db: DatabaseSync, id: string): ManagerProfile | undefined {
  const row = db
    .prepare('SELECT id,name,portrait,quirks,age_lines AS ageLines FROM managers WHERE id=?')
    .get(id) as Parameters<typeof managerIdentity>[0] | undefined;
  if (!row) return undefined;
  const affiliation = db
    .prepare(
      `SELECT t.id AS teamId,t.name AS teamName,l.id AS leagueId,l.name AS leagueName
    FROM season_managers a JOIN seasons s ON s.id=a.season_id JOIN teams t ON t.id=a.team_id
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
    FROM season_managers a JOIN seasons s ON s.id=a.season_id JOIN teams t ON t.id=a.team_id
    WHERE a.manager_id=? AND s.schedule_published=1 ORDER BY s.number DESC`,
    )
    .all(id) as unknown as (Omit<
    ManagerProfile['assignments'][number],
    'regular' | 'postseason'
  > & { seasonId: string })[];
  const records = db.prepare(`WITH sides AS (
    SELECT g.phase,'away' AS side,d.winner,r.manager_moves -> '$.away' AS moves
    FROM season_schedule g JOIN league_game_results r ON r.game_id=g.id JOIN decided_league_games d ON d.game_id=g.id
    WHERE g.calendar_season_id=? AND g.away_team_id=? AND r.manager_moves IS NOT NULL
    UNION ALL
    SELECT g.phase,'home',d.winner,r.manager_moves -> '$.home'
    FROM scheduled_games g JOIN league_game_results r ON r.game_id=g.id JOIN decided_league_games d ON d.game_id=g.id
    WHERE g.season_id=? AND g.home_team_id=? AND r.manager_moves IS NOT NULL
  )
  SELECT phase,count(*) AS games,count(*) FILTER (WHERE side=winner) AS wins,count(*) FILTER (WHERE side<>winner) AS losses,
    sum(moves ->> '$.openingChanges') AS openingChanges,sum(moves ->> '$.tacticalMoves') AS tacticalMoves,
    sum(moves ->> '$.substitutions') AS substitutions,sum(moves ->> '$.mandatoryChanges') AS mandatoryChanges
  FROM sides WHERE winner IS NOT NULL GROUP BY phase`);
  return {
    ...managerIdentity(row),
    ...(affiliation && {
      team: { id: String(affiliation.teamId), name: String(affiliation.teamName) },
      league: { id: String(affiliation.leagueId), name: String(affiliation.leagueName) },
    }),
    assignments: assigned.map(({ seasonId, ...assignment }) => {
      const stats = records.all(
        seasonId,
        assignment.clubId,
        seasonId,
        assignment.clubId,
      ) as unknown as (ManagerRecord & { phase: 'regular' | 'postseason' })[];
      const find = (phase: 'regular' | 'postseason') =>
        stats.find((record) => record.phase === phase) ?? empty;
      return { ...assignment, regular: find('regular'), postseason: find('postseason') };
    }),
  };
}
