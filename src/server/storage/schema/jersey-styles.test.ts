import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations } from '#server/storage/database';
import { migrations } from '#server/storage/migrations';
import { initializeLeague } from '#server/league/repository';
import { expandedJerseySchema } from './season-branding-schema.ts';

it('preserves existing and historical uniforms when adding new jersey styles', () => {
  using db = new DatabaseSync(':memory:');
  const index = migrations.indexOf(expandedJerseySchema);
  expect(index).toBeGreaterThan(0);
  applyMigrations(db, migrations.slice(0, index));
  initializeLeague(db, { seed: 81, preset: 'short' });
  db.prepare("UPDATE teams SET jersey_style='3' WHERE id='north-1'").run();
  db.prepare("UPDATE season_club_branding SET jersey_style='2' WHERE team_id='north-1'").run();
  applyMigrations(db);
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
