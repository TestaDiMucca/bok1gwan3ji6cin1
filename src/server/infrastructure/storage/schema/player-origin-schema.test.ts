import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { seedLegacyLeague } from '#server/infrastructure/storage/legacy-league-fixture';
it('backfills compatible origins without rewriting saved identities, interests or frozen games', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, 4));
  seedLegacyLeague(db, 81);
  const index = migrations.findIndex(
    (step) => typeof step === 'function' && step.name === 'playerOriginSchema',
  );
  applyMigrations(db, migrations.slice(0, index));
  const rows = db.prepare('SELECT id,player FROM players ORDER BY id LIMIT 2').all();
  const city = String(db.prepare('SELECT id FROM world_cities LIMIT 1').get()!.id);
  db.prepare("UPDATE players SET player=json_set(player,'$.hometown',?) WHERE id=?").run(
    city,
    rows[0]!.id,
  );
  db.prepare(
    "UPDATE players SET retired=1,player=json_set(player,'$.hometown','Old Foreign Place','$.locale','unknown-legacy') WHERE id=?",
  ).run(rows[1]!.id);
  const before = db.prepare('SELECT id,player FROM players ORDER BY id').all();
  const frozen = '{"engine":8,"hometown":"old","snapshot":"unchanged"}';
  db.prepare(
    "INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors) VALUES('continental-1-regular-1-1',?,?,0,'live',1,'away',0,0,0,0,0,0)",
  ).run(frozen, frozen);
  applyMigrations(db);
  applyMigrations(db);
  const read = (id: unknown) =>
    JSON.parse(String(db.prepare('SELECT player FROM players WHERE id=?').get(String(id))!.player));
  for (const row of before) {
    const original = JSON.parse(String(row.player));
    const migrated = read(row.id);
    for (const key of [
      'name',
      'locale',
      'portrait',
      'traits',
      'battingProfile',
      'pitchingProfile',
      'interests',
    ])
      expect(migrated[key]).toEqual(original[key]);
  }
  expect(read(rows[0]!.id).birthplace).toEqual({ kind: 'city', cityId: city });
  expect(read(rows[1]!.id).birthplace).toEqual({
    kind: 'abroad',
    placeName: 'Old Foreign Place',
    locale: 'unknown-legacy',
  });
  expect(db.prepare('SELECT inputs,snapshot FROM league_game_runs').get()).toEqual({
    inputs: frozen,
    snapshot: frozen,
  });
  expect(
    db
      .prepare('SELECT original_hometown FROM player_origin_imports WHERE player_id=?')
      .get(rows[1]!.id),
  ).toEqual({ original_hometown: 'Old Foreign Place' });
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
