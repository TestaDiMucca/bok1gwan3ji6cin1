import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { seedLegacyLeague } from '#server/infrastructure/storage/legacy-league-fixture';
import { readCities } from '#server/world/cities/repository';
import { readInterests } from '#server/baseball/players/interests';

it('migrates hobbies losslessly including retired and explicit-empty profiles without rewriting frozen inputs', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, 4));
  seedLegacyLeague(db, 81);
  const index = migrations.findIndex(
    (step) => typeof step === 'function' && step.name === 'worldEnrichmentSchema',
  );
  applyMigrations(db, migrations.slice(0, index));
  const ids = db
    .prepare('SELECT id FROM players ORDER BY id LIMIT 3')
    .all()
    .map(({ id }) => String(id));
  const legacy = 'Restoring clocks, quietly';
  db.prepare(
    "UPDATE players SET player=json_set(json_remove(player,'$.interests'),'$.hobbies','Chess') WHERE id=?",
  ).run(ids[0]);
  db.prepare(
    "UPDATE players SET retired=1,player=json_set(json_remove(player,'$.interests'),'$.hobbies',?) WHERE id=?",
  ).run(legacy, ids[1]);
  db.prepare(
    "UPDATE players SET player=json_set(player,'$.interests',json('[]'),'$.hobbies','Chess') WHERE id=?",
  ).run(ids[2]);
  const before = JSON.parse(
    String(db.prepare('SELECT player FROM players WHERE id=?').get(ids[0])!.player),
  );
  const cities = db.prepare('SELECT id,name,x,y FROM world_cities ORDER BY id').all();
  const inputs = '{"legacy":true,"hobbies":"Frozen text"}';
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES('continental-1-regular-1-1',?, ?,4,'live',1,'away',0,0,0,0,0,0)`,
  ).run(inputs, inputs);
  applyMigrations(db);
  applyMigrations(db);
  const profile = (id: string) =>
    JSON.parse(String(db.prepare('SELECT player FROM players WHERE id=?').get(id)!.player));
  expect(profile(ids[0]!)).toMatchObject({
    interests: ['chess'],
    name: before.name,
    traits: before.traits,
    portrait: before.portrait,
  });
  const imported = profile(ids[1]!).interests[0];
  expect(readInterests(db).find(({ id }) => id === imported)).toMatchObject({
    name: legacy,
    weight: 0,
    rarity: 'imported',
  });
  expect(profile(ids[2]!).interests).toEqual([]);
  expect(
    db
      .prepare(
        "SELECT count(*) AS total FROM players WHERE json_type(player,'$.hobbies') IS NOT NULL",
      )
      .get()?.total,
  ).toBe(0);
  expect(db.prepare('SELECT inputs,snapshot FROM league_game_runs').get()).toEqual({
    inputs,
    snapshot: inputs,
  });
  expect(db.prepare('SELECT id,name,x,y FROM world_cities ORDER BY id').all()).toEqual(cities);
  expect(readCities(db).every(({ hostTier }) => hostTier === 'topLevel')).toBe(true);
  expect(
    db.prepare('SELECT original_text FROM player_interest_imports WHERE player_id=?').get(ids[1]),
  ).toEqual({ original_text: legacy });
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
