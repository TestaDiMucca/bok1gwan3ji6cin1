import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { headlineSchema } from './schema.ts';
import { announcementSchema } from './announcement-schema.ts';
import { announceNewsOnline, announceOpeningSlate } from './announcements.ts';

it('announces the wire and each published league opening once', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE leagues(id TEXT PRIMARY KEY,name TEXT,competition_kind TEXT);
    CREATE TABLE teams(id TEXT PRIMARY KEY);
    CREATE TABLE seasons(id TEXT PRIMARY KEY,league_id TEXT,schedule_published INTEGER);
    CREATE TABLE scheduled_games(id TEXT PRIMARY KEY,season_id TEXT,away_season_id TEXT,slate INTEGER,phase TEXT);
    CREATE VIEW season_schedule AS SELECT id,season_id AS calendar_season_id,slate,0 AS calendar_slot,
      NULL AS home_team_id,NULL AS away_team_id,phase FROM scheduled_games;
    CREATE TABLE season_clubs(season_id TEXT,team_id TEXT);
    ${headlineSchema}
    ${announcementSchema}
    INSERT INTO leagues VALUES('l','Harbor League','ordinary'),('f','Farm','farm');
    INSERT INTO seasons VALUES('s','l',1),('fs','f',1),('draft','l',0);
    INSERT INTO scheduled_games VALUES('g','s',NULL,1,'regular'),('f','fs',NULL,1,'regular'),
      ('d','draft',NULL,1,'regular'),('later','s',NULL,2,'regular');`);
  announceNewsOnline(db, 10);
  announceNewsOnline(db, 20);
  for (const game of ['f', 'd', 'later', 'g', 'g']) announceOpeningSlate(db, game, 30);
  expect(
    db
      .prepare('SELECT kind FROM headlines ORDER BY kind')
      .all()
      .map((row) => row.kind),
  ).toEqual(['newsOnline', 'openingSlate']);
  db.exec('DELETE FROM headlines');
  announceNewsOnline(db, 100);
  announceOpeningSlate(db, 'g', 100);
  expect(db.prepare('SELECT count(*) n FROM headlines').get()?.n).toBe(0);
});
