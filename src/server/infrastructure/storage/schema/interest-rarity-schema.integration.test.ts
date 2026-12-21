import { expect, it } from 'vitest';
import { applyMigrations, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { syncInterests } from '#server/baseball/players/interests';
import { interestRaritySchema } from './interest-rarity-schema.ts';
import { migrations } from '#server/infrastructure/storage/migrations';

it('allows very rare interests and preserves existing interests and imports', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2718, preset: 'short' });
  const playerId = String(db.prepare('SELECT id FROM players LIMIT 1').get()!.id);
  db.exec(`
    PRAGMA foreign_keys=ON;
    DROP TABLE player_interest_imports;
    DROP TABLE world_interests;
    CREATE TABLE world_interests(
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      weight REAL NOT NULL CHECK(weight>=0),
      rarity TEXT NOT NULL CHECK(rarity IN ('veryCommon','common','rare','imported'))
    ) STRICT;
    INSERT INTO world_interests VALUES('chess','Chess',4,'common');
    INSERT INTO world_interests VALUES('imported-test','Legacy interest',0,'imported');
    CREATE TABLE player_interest_imports(
      player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      original_text TEXT NOT NULL,
      interest_id TEXT NOT NULL REFERENCES world_interests(id)
    ) STRICT;
  `);
  db.prepare('INSERT INTO player_interest_imports VALUES(?,?,?)').run(
    playerId,
    'Legacy interest',
    'imported-test',
  );
  const interestRarityVersion = migrations.indexOf(interestRaritySchema);
  expect(interestRarityVersion).toBeGreaterThan(0);
  db.exec(`PRAGMA user_version=${interestRarityVersion}`);

  applyMigrations(db, migrations.slice(0, interestRarityVersion + 1));
  syncInterests(db);

  expect(db.prepare("SELECT rarity FROM world_interests WHERE id='chess'").get()).toEqual({
    rarity: 'common',
  });
  expect(db.prepare("SELECT rarity FROM world_interests WHERE id='imported-test'").get()).toEqual({
    rarity: 'imported',
  });
  expect(db.prepare("SELECT rarity FROM world_interests WHERE id='cantonesePop'").get()).toEqual({
    rarity: 'veryRare',
  });
  expect(db.prepare("SELECT rarity FROM world_interests WHERE id='beerTasting'").get()).toEqual({
    rarity: 'rare',
  });
  expect(db.prepare('SELECT * FROM player_interest_imports').get()).toEqual({
    player_id: playerId,
    original_text: 'Legacy interest',
    interest_id: 'imported-test',
  });
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
