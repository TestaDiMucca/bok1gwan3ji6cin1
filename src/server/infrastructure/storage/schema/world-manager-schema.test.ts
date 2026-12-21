import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { managerEditorSchema, managerSchema } from './manager-schema.ts';
import { migrateWorldManagers } from './world-manager-schema.ts';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';

it('migrates manager identities without club ownership and preserves published assignments and edited profiles', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE teams(id TEXT PRIMARY KEY,name TEXT);
    CREATE TABLE seasons(id TEXT PRIMARY KEY,league_id TEXT,number INTEGER,schedule_published INTEGER);
    CREATE TABLE season_clubs(season_id TEXT,team_id TEXT REFERENCES teams(id),PRIMARY KEY(season_id,team_id));
    CREATE TABLE season_playoffs(season_id TEXT PRIMARY KEY,champion_team_id TEXT);
    CREATE TABLE league_game_results(game_id TEXT PRIMARY KEY);
    INSERT INTO teams VALUES('former-club','Former Club'),('draft-club','Draft Club');
    INSERT INTO seasons VALUES('past','league-a',1,1);
    INSERT INTO season_clubs VALUES('past','former-club');`);
  managerSchema(db);
  managerEditorSchema(db);
  db.prepare(
    "UPDATE club_managers SET name='Preserved Name',quirks=?,revision=4 WHERE id='former-club-manager-1'",
  ).run(JSON.stringify([{ key: 'careful', strength: 0.75 }]));
  const identity = db
    .prepare(
      "SELECT id,name,portrait,age_lines,quirks,revision FROM club_managers WHERE id='former-club-manager-1'",
    )
    .get();
  const assignments = db.prepare('SELECT * FROM season_managers').all();
  migrateWorldManagers(db);
  migrateWorldManagers(db);
  expect(
    db
      .prepare(
        "SELECT id,name,portrait,age_lines,quirks,revision FROM managers WHERE id='former-club-manager-1'",
      )
      .get(),
  ).toEqual(identity);
  expect(db.prepare('SELECT * FROM season_managers').all()).toEqual(assignments);
  expect(readSeasonManager(db, 'past', 'former-club')).toMatchObject({
    name: 'Preserved Name',
    quirks: [{ key: 'careful', strength: 0.75 }],
  });
  expect(
    db
      .prepare('PRAGMA table_info(managers)')
      .all()
      .map(({ name }) => name),
  ).not.toContain('team_id');
  expect(
    db.prepare("SELECT name FROM sqlite_schema WHERE name='club_managers'").get(),
  ).toBeUndefined();
  db.exec("DELETE FROM teams WHERE id='draft-club'");
  expect(db.prepare("SELECT id FROM managers WHERE id='draft-club-manager-1'").get()).toBeTruthy();
  db.exec(`INSERT INTO teams VALUES('next-club','Next Club');
    INSERT INTO seasons VALUES('next','league-b',1,1);
    INSERT INTO season_clubs VALUES('next','next-club');`);
  const appoint = () =>
    db
      .prepare('INSERT INTO season_managers VALUES(?,?,?)')
      .run('next', 'next-club', 'former-club-manager-1');
  expect(appoint).toThrow('already has an active season assignment');
  db.exec("INSERT INTO season_playoffs VALUES('past','former-club')");
  appoint();
  expect(readSeasonManager(db, 'next', 'next-club')?.id).toBe('former-club-manager-1');
  expect(readSeasonManager(db, 'past', 'former-club')?.id).toBe('former-club-manager-1');
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
