import type { DatabaseSync } from 'node:sqlite';
import { readSeason } from '#server/baseball/league/repository';

/** Resolve a team link without loading the world directory or league overview. */
export function readTeamContext(
  db: DatabaseSync,
  id: string,
  requestedLeague?: string,
  seasonNumber?: number,
) {
  const team = db
    .prepare(
      `SELECT t.name,d.league_id AS leagueId FROM teams t
    JOIN divisions d ON d.id=t.division_id WHERE t.id=?`,
    )
    .get(id);
  if (!team || (requestedLeague && team.leagueId !== requestedLeague)) return null;
  const season = readSeason(db, String(team.leagueId), seasonNumber);
  if (
    !season ||
    !db.prepare('SELECT 1 FROM season_clubs WHERE season_id=? AND team_id=?').get(season.id, id)
  )
    return null;
  return { leagueId: season.leagueId, mode: season.mode, name: String(team.name) };
}
