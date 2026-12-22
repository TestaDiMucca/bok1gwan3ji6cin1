import type { DatabaseSync } from 'node:sqlite';
import type { PlayerClub } from '#models/player-directory';

/** Read the clubs shown on city and park pages. */
export function readPublicCityClubs(
  db: DatabaseSync,
  cityId: string,
  parkId?: string,
): PlayerClub[] {
  return db
    .prepare(
      `SELECT t.id,t.name,t.primary_color AS primaryColor,t.secondary_color AS secondaryColor,
        l.id AS leagueId,l.name AS leagueName,l.logo_id AS leagueLogo,l.color AS leagueColor
       FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
       WHERE t.city_id=? AND l.competition_kind='ordinary' AND (? IS NULL OR t.park_id=?)
       AND EXISTS(SELECT 1 FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id
         WHERE sc.team_id=t.id AND s.schedule_published=1)
       ORDER BY t.name,t.id`,
    )
    .all(cityId, parkId ?? null, parkId ?? null)
    .map((row) => ({
      id: String(row.id),
      name: String(row.name),
      leagueId: String(row.leagueId),
      primaryColor: String(row.primaryColor),
      secondaryColor: String(row.secondaryColor),
      league: {
        id: String(row.leagueId),
        name: String(row.leagueName),
        logoId: row.leagueLogo as string | null,
        color: String(row.leagueColor),
      },
    }));
}
