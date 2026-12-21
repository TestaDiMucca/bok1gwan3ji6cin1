import {
  addFixtureParkColumns,
  removeFixtureParkColumns,
} from '#server/infrastructure/storage/fixtures/legacy-park-columns';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations, inTransaction } from '#server/infrastructure/storage/database';
import { playerDevelopmentSchema } from '#server/infrastructure/storage/schema/player-development-schema';
import { migrations } from '#server/infrastructure/storage/migrations';
import { initializeLeague } from '#server/baseball/league/repository';
import { provisionPendingDefaultFarms } from '#server/baseball/farms/provisioning/default-farms';

it('backfills only verifiable demotion seasons when upgrading an existing world', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(playerDevelopmentSchema)));
  addFixtureParkColumns(db);
  initializeLeague(db, { seed: 48, preset: 'short' });
  inTransaction(db, () => {
    while (provisionPendingDefaultFarms(db, { farmLimit: 10, playerBatchSize: 25 })) {
      /* bounded fixture population */
    }
  });
  const link = db.prepare('SELECT parent_team_id,farm_team_id FROM club_farm_links LIMIT 1').get()!;
  const player = db
    .prepare("SELECT id FROM club_roster WHERE team_id=? AND role='batter' LIMIT 1")
    .get(link.parent_team_id)!;
  const game = db
    .prepare('SELECT id FROM scheduled_games WHERE home_team_id=? OR away_team_id=? LIMIT 1')
    .get(link.parent_team_id, link.parent_team_id)!;
  const key = `farm-decision:${link.parent_team_id}:${game.id}:final`;
  db.prepare(
    `INSERT INTO farm_decision_receipts(parent_team_id,source_game_id,phase,outcome,completed_at,payload)
    VALUES(?,?,'final','moved',10,'{}')`,
  ).run(link.parent_team_id, game.id);
  const insert =
    db.prepare(`INSERT INTO farm_move_receipts(operation_key,player_id,from_team_id,to_team_id,slot,reason,completed_at,payload)
    VALUES(?,?,?,?,1,'demotion',10,'{}')`);
  insert.run(key, player.id, link.parent_team_id, link.farm_team_id);
  insert.run('unverified', player.id, link.parent_team_id, link.farm_team_id);
  removeFixtureParkColumns(db);
  applyMigrations(db);
  expect(
    db.prepare('SELECT source_season_id FROM farm_move_receipts WHERE operation_key=?').get(key),
  ).toEqual({ source_season_id: 'continental-1' });
  expect(
    db
      .prepare("SELECT source_season_id FROM farm_move_receipts WHERE operation_key='unverified'")
      .get(),
  ).toEqual({ source_season_id: null });
  expect(db.prepare('SELECT count(*) AS n FROM player_development_receipts').get()?.n).toBe(0);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0);
});
