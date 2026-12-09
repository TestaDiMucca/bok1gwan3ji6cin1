import type { DatabaseSync } from 'node:sqlite';
import type { ClubUniform } from '#models/artwork';

export function freezeSeasonBranding(db: DatabaseSync, seasonId: string) {
  db.prepare(
    `INSERT INTO season_league_branding(season_id,logo_id,accent)
    SELECT s.id,l.logo_id,l.accent FROM seasons s JOIN leagues l ON l.id=s.league_id WHERE s.id=?
    ON CONFLICT(season_id) DO NOTHING`,
  ).run(seasonId);
  db.prepare(
    `INSERT INTO season_club_branding(season_id,team_id,logo_id,primary_color,secondary_color,cap_style,jersey_style)
    SELECT sc.season_id,t.id,t.logo_id,t.primary_color,t.secondary_color,t.cap_style,t.jersey_style
    FROM season_clubs sc JOIN teams t ON t.id=sc.team_id WHERE sc.season_id=?
    ON CONFLICT(season_id,team_id) DO NOTHING`,
  ).run(seasonId);
}

// A reseed publishes a new set of games before matching draft preferences can be restored.
export function captureReseededBranding(db: DatabaseSync) {
  db.exec('DELETE FROM season_club_branding; DELETE FROM season_league_branding');
  for (const { id } of db.prepare('SELECT id FROM seasons WHERE schedule_published=1').all()) {
    freezeSeasonBranding(db, String(id));
  }
}

export function readSeasonClubBranding(db: DatabaseSync, seasonId: string, teamId: string) {
  const row = db
    .prepare(
      `
    SELECT b.logo_id AS logoId,b.primary_color AS primaryColor,b.secondary_color AS secondaryColor,
           b.cap_style AS capStyle,b.jersey_style AS jerseyStyle,
           s.league_id AS leagueId,l.portrait_caps AS caps,
           CASE WHEN s.number<(SELECT max(next.number) FROM seasons next WHERE next.league_id=s.league_id AND next.schedule_published=1)
                THEN s.number END AS linkSeason
    FROM season_club_branding b
    JOIN seasons s ON s.id=b.season_id JOIN leagues l ON l.id=s.league_id
    WHERE b.season_id=? AND b.team_id=?
  `,
    )
    .get(seasonId, teamId);
  if (!row) return undefined;
  return {
    logoId: row.logoId as string | null,
    primaryColor: String(row.primaryColor),
    secondaryColor: String(row.secondaryColor),
    leagueId: String(row.leagueId),
    portraitCaps: row.caps !== 0,
    capStyle: row.capStyle as ClubUniform['capStyle'],
    jerseyStyle: (row.jerseyStyle ?? undefined) as ClubUniform['jerseyStyle'],
    seasonNumber: row.linkSeason == null ? undefined : Number(row.linkSeason),
  };
}
