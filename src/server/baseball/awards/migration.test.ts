import {
  addFixtureParkColumns,
  removeFixtureParkColumns,
} from '#server/infrastructure/storage/fixtures/legacy-park-columns';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { upgradeAwardSchema } from '#server/infrastructure/storage/schema/award-schema';
import { initializeLeague } from '#server/baseball/league/repository';
import { seedCompletedMarketSeason } from '#server/baseball/offseason/fixtures/market';
import { closeAwardRosterBoundary } from './boundary.ts';

it('upgrades worlds with the earlier award schema and resumes roster tracking', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(upgradeAwardSchema)));
  addFixtureParkColumns(db);
  initializeLeague(db, { seed: 75, preset: 'short' });
  const season = seedCompletedMarketSeason(db);
  db.exec(`
    DROP TRIGGER award_track_season;
    DROP TRIGGER award_track_club;
    DROP TRIGGER award_track_assignment;
    ALTER TABLE award_roster_tracking DROP COLUMN closed;
    DROP TRIGGER award_track_new_player;
    DROP TABLE award_new_players;
    DROP INDEX active_award_modifiers;
    ALTER TABLE offseason_tick_players DROP COLUMN award_effect;
    CREATE TRIGGER award_track_season AFTER INSERT ON seasons BEGIN
      INSERT INTO award_roster_tracking VALUES(NEW.id,1);
    END;
  `);

  removeFixtureParkColumns(db);
  applyMigrations(db);
  expect(
    db.prepare('SELECT closed FROM award_roster_tracking WHERE season_id=?').get(season),
  ).toEqual({
    closed: 1,
  });
  expect(db.prepare('SELECT count(*) AS n FROM award_new_players').get()).toEqual({ n: 0 });
  const player = db.prepare('SELECT id FROM players LIMIT 1').get()!;
  db.prepare(
    'INSERT INTO players(id,role,player,public_known) SELECT ?,role,player,0 FROM players WHERE id=?',
  ).run('new-award-player', player.id);
  expect(
    db.prepare('SELECT player_id FROM award_new_players WHERE player_id=?').get('new-award-player'),
  ).toEqual({ player_id: 'new-award-player' });
  const game = db
    .prepare('SELECT id FROM season_schedule WHERE calendar_season_id=? LIMIT 1')
    .get(season)!;
  expect(() => closeAwardRosterBoundary(db, String(game.id))).not.toThrow();
  initializeLeague(db, { seed: 75, preset: 'short', league: 'coastal' });
  expect(
    db.prepare('SELECT complete FROM award_roster_tracking WHERE season_id=?').get('coastal-1'),
  ).toEqual({ complete: 1 });
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
