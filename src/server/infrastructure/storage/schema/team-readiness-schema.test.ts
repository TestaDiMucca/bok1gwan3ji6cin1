import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { seedLegacyLeague } from '#server/infrastructure/storage/legacy-league-fixture';

it('migrates in one step without changing profiles, identities or frozen inputs and locks started leagues', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, 4));
  seedLegacyLeague(db, 81);
  const index = migrations.findIndex(
    (step) => typeof step === 'function' && step.name === 'teamReadinessSchema',
  );
  applyMigrations(db, migrations.slice(0, index));
  const before = db.prepare('SELECT id,player FROM players ORDER BY id').all();
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES('continental-1-regular-1-1','{}','{}',0,'live',1,'away',0,0,0,0,0,0)`,
  ).run();
  applyMigrations(db);
  applyMigrations(db);
  expect(db.prepare('SELECT id,player FROM players ORDER BY id').all()).toEqual(before);
  expect(db.prepare('SELECT classification,class_locked,motto FROM leagues').get()).toEqual({
    classification: 'sun',
    class_locked: 1,
    motto: '',
  });
  expect(
    db
      .prepare('SELECT DISTINCT readiness,peak,policy_version,revision FROM player_readiness')
      .all(),
  ).toEqual([{ readiness: 0, peak: 0, policy_version: 1, revision: 0 }]);
  expect(db.prepare('SELECT count(*) AS n FROM player_readiness').get()?.n).toBe(before.length);
  expect(db.prepare('SELECT inputs,snapshot FROM league_game_runs').get()).toEqual({
    inputs: '{}',
    snapshot: '{}',
  });
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
