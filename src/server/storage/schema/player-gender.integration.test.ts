import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations } from '../database.ts';
import { migrations } from '../migrations.ts';

it('backfills missing player gender and keeps the column tied to the profile', () => {
  using db = new DatabaseSync(':memory:');
  const genderMigration = migrations.findIndex(
    (step) => typeof step === 'string' && step.includes('CREATE TRIGGER players_default_gender'),
  );
  expect(genderMigration).toBeGreaterThan(0);
  applyMigrations(db, migrations.slice(0, genderMigration));
  const insert = db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)');
  insert.run('legacy', 'batter', '{}');
  insert.run('recorded', 'pitcher', '{"gender":"F"}');
  applyMigrations(db);
  const read = db.prepare('SELECT gender,player FROM players WHERE id=?');
  expect(read.get('legacy')).toMatchObject({ gender: 'M', player: '{"gender":"M"}' });
  expect(read.get('recorded')?.gender).toBe('F');
  insert.run('new', 'batter', '{}');
  expect(read.get('new')).toMatchObject({ gender: 'M', player: '{"gender":"M"}' });
  db.exec(`UPDATE players SET player=json_set(player,'$.gender','F') WHERE id='legacy'`);
  expect(read.get('legacy')?.gender).toBe('F');
  expect(() =>
    db.exec(`UPDATE players SET player=json_set(player,'$.gender','X') WHERE id='legacy'`),
  ).toThrow();
});
