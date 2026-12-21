import { neutralUniform } from '#data/portraits/catalog';

export const seasonBrandingSchema = `
  CREATE TABLE season_league_branding (
    season_id TEXT PRIMARY KEY REFERENCES seasons(id) ON DELETE CASCADE,
    logo_id TEXT REFERENCES artwork(id),
    accent TEXT NOT NULL CHECK(accent IN ('forest','coast'))
  ) STRICT;

  CREATE TABLE season_club_branding (
    season_id TEXT NOT NULL,
    team_id TEXT NOT NULL,
    logo_id TEXT REFERENCES artwork(id),
    primary_color TEXT NOT NULL,
    secondary_color TEXT NOT NULL,
    PRIMARY KEY(season_id,team_id),
    FOREIGN KEY(season_id,team_id) REFERENCES season_clubs(season_id,team_id) ON DELETE CASCADE
  ) STRICT;

  INSERT INTO season_league_branding(season_id,accent)
    SELECT s.id,l.accent FROM seasons s JOIN leagues l ON l.id=s.league_id WHERE s.schedule_published=1;
  INSERT INTO season_club_branding(season_id,team_id,primary_color,secondary_color)
    SELECT sc.season_id,sc.team_id,'${neutralUniform.primary}','${neutralUniform.secondary}'
    FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id WHERE s.schedule_published=1;
`;

export const clubUniformSchema = `
  ALTER TABLE teams ADD COLUMN cap_style TEXT NOT NULL DEFAULT '1' CHECK(cap_style IN ('1','2'));
  ALTER TABLE teams ADD COLUMN jersey_style TEXT NOT NULL DEFAULT '1' CHECK(jersey_style IN ('1','2','3'));
  ALTER TABLE season_club_branding ADD COLUMN cap_style TEXT NOT NULL DEFAULT '1' CHECK(cap_style IN ('1','2'));
  ALTER TABLE season_club_branding ADD COLUMN jersey_style TEXT CHECK(jersey_style IN ('1','2','3'));
`;

export const expandedJerseySchema = `
  ALTER TABLE teams RENAME COLUMN jersey_style TO old_jersey_style;
  ALTER TABLE teams ADD COLUMN jersey_style TEXT NOT NULL DEFAULT '1' CHECK(jersey_style IN ('1','2','3','4','5','6','7'));
  UPDATE teams SET jersey_style=old_jersey_style;
  ALTER TABLE teams DROP COLUMN old_jersey_style;
  ALTER TABLE season_club_branding RENAME COLUMN jersey_style TO old_jersey_style;
  ALTER TABLE season_club_branding ADD COLUMN jersey_style TEXT CHECK(jersey_style IN ('1','2','3','4','5','6','7'));
  UPDATE season_club_branding SET jersey_style=old_jersey_style;
  ALTER TABLE season_club_branding DROP COLUMN old_jersey_style;
`;
