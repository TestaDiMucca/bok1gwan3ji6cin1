import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { expandedJerseySchema } from './season-branding-schema.ts';

it('preserves existing and historical uniforms when adding new jersey styles', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE teams (id TEXT PRIMARY KEY, jersey_style TEXT NOT NULL CHECK(jersey_style IN ('1','2','3')));
    CREATE TABLE season_club_branding (team_id TEXT PRIMARY KEY, jersey_style TEXT CHECK(jersey_style IN ('1','2','3')));
    INSERT INTO teams VALUES ('north-1','3');
    INSERT INTO season_club_branding VALUES ('north-1','2');
  `);
  db.exec(expandedJerseySchema);
  expect(db.prepare("SELECT jersey_style FROM teams WHERE id='north-1'").get()?.jersey_style).toBe(
    '3',
  );
  expect(
    db.prepare("SELECT jersey_style FROM season_club_branding WHERE team_id='north-1'").get()
      ?.jersey_style,
  ).toBe('2');
  for (const style of ['4', '5', '6', '7']) {
    db.prepare("UPDATE teams SET jersey_style=? WHERE id='north-1'").run(style);
    db.prepare("UPDATE season_club_branding SET jersey_style=? WHERE team_id='north-1'").run(style);
  }
  expect(() => db.prepare("UPDATE teams SET jersey_style='8' WHERE id='north-1'").run()).toThrow();
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
