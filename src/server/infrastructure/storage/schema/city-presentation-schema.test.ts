import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { seedLegacyLeague } from '#server/infrastructure/storage/legacy-league-fixture';
import { readCity } from '#server/world/cities/repository';

it('removes city and world timezone configuration while preserving calendars and identities', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, 4));
  seedLegacyLeague(db, 81);
  const index = migrations.findIndex(
    (step) => typeof step === 'function' && step.name === 'cityPresentationSchema',
  );
  applyMigrations(db, migrations.slice(0, index));
  const cities = db.prepare('SELECT id,name,x,y FROM world_cities ORDER BY id').all();
  const games = db.prepare('SELECT * FROM scheduled_games ORDER BY id').all();
  const seasons = db.prepare('SELECT * FROM seasons ORDER BY id').all();
  const clubs = db.prepare('SELECT * FROM season_clubs ORDER BY team_id').all();
  applyMigrations(db);
  applyMigrations(db);
  expect(db.prepare('SELECT id,name,x,y FROM world_cities ORDER BY id').all()).toEqual(cities);
  expect(db.prepare('SELECT * FROM scheduled_games ORDER BY id').all()).toEqual(games);
  // Later migrations can add season fields without changing the preserved values.
  expect(db.prepare('SELECT * FROM seasons ORDER BY id').all()).toMatchObject(seasons);
  expect(db.prepare('SELECT * FROM season_clubs ORDER BY team_id').all()).toEqual(clubs);
  for (const table of ['world_cities', 'world_settings'])
    expect(
      db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map(({ name }) => name),
    ).not.toContain('time_zone');
  expect(db.prepare('SELECT name FROM world_settings').get()?.name).toBe('First World');
  const id = String(cities[0]!.id);
  db.prepare("UPDATE world_cities SET population=12000,host_override='moonLevel' WHERE id=?").run(
    id,
  );
  expect(readCity(db, id)).toMatchObject({ tier: 'moonLevel', hostTier: 'moonLevel' });
  expect(readCity(db, id)).not.toHaveProperty('timeZone');
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
