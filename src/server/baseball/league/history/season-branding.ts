import type { DatabaseSync } from 'node:sqlite';
import type { ClubUniform } from '#models/artwork';
import { isLetterLogo } from '#helpers/letter-logo';

// Only the first custom logo replaces the default in the active season snapshot.
export function replaceDefaultSeasonLogo(
  db: DatabaseSync,
  owner: { kind: 'league' | 'team'; id: string },
  previous: string | null,
  next: string | null,
) {
  if ((previous && !isLetterLogo(previous)) || !next || isLetterLogo(next)) return;
  const activeSeason = `SELECT s.id FROM seasons s
    WHERE s.schedule_published=1
      AND s.number=(SELECT max(current.number) FROM seasons current
        WHERE current.league_id=s.league_id AND current.schedule_published=1)
      AND NOT EXISTS (SELECT 1 FROM season_playoffs p
        WHERE p.season_id=s.id AND p.champion_team_id IS NOT NULL)`;
  const defaultLogo = "(logo_id IS NULL OR logo_id GLOB 'default-letter-[a-z]')";
  if (owner.kind === 'league') {
    db.prepare(
      `UPDATE season_league_branding SET logo_id=? WHERE ${defaultLogo}
      AND season_id IN (${activeSeason} AND s.league_id=?)`,
    ).run(next, owner.id);
  } else {
    db.prepare(
      `UPDATE season_club_branding SET logo_id=? WHERE team_id=? AND ${defaultLogo}
      AND season_id IN (${activeSeason})`,
    ).run(next, owner.id);
  }
}

export function freezeSeasonBranding(db: DatabaseSync, seasonId: string) {
  db.prepare(
    `INSERT INTO season_league_branding(season_id,logo_id,accent,color,motto)
    SELECT s.id,l.logo_id,l.accent,l.color,l.motto FROM seasons s JOIN leagues l ON l.id=s.league_id WHERE s.id=?
    ON CONFLICT(season_id) DO NOTHING`,
  ).run(seasonId);
  db.prepare(
    `INSERT INTO season_club_branding(season_id,team_id,logo_id,primary_color,secondary_color,cap_style,jersey_style,motto)
    SELECT sc.season_id,t.id,t.logo_id,t.primary_color,t.secondary_color,t.cap_style,t.jersey_style,t.motto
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
    SELECT s.classification, CASE WHEN s.number=(SELECT max(number) FROM seasons WHERE league_id=s.league_id) THEN t.motto ELSE b.motto END AS motto,b.logo_id AS logoId,b.primary_color AS primaryColor,b.secondary_color AS secondaryColor,
           b.cap_style AS capStyle,b.jersey_style AS jerseyStyle,
           s.league_id AS leagueId,l.portrait_caps AS caps,
           CASE WHEN s.number<(SELECT max(next.number) FROM seasons next WHERE next.league_id=s.league_id AND next.schedule_published=1)
                THEN s.number END AS linkSeason
    FROM season_club_branding b
    JOIN teams t ON t.id=b.team_id JOIN seasons s ON s.id=b.season_id JOIN leagues l ON l.id=s.league_id
    WHERE b.season_id=? AND b.team_id=?
  `,
    )
    .get(seasonId, teamId);
  if (!row) return undefined;
  return {
    motto: String(row.motto),
    classification: row.classification as import('#models/league/classification').LeagueClass,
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
