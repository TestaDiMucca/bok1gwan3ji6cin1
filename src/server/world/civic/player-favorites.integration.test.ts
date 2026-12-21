import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { playerCivicFavoritesSchema } from '#server/infrastructure/storage/schema/player-civic-favorites-schema';
import { openInstallation } from '#server/world/lifecycle/installation';
import { initializeLeague } from '#server/baseball/league/repository';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { draftPlayer } from '#server/application/management/players/player-directory';
import { readWorldPlayer } from '#server/baseball/players/directory';
import { readPlayerCivicFavorites } from './player-favorites.ts';

it('backfills existing players during migration and preserves the result on reopening', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(playerCivicFavoritesSchema)));
  db.exec(`INSERT INTO world_cities(id,name,x,y) VALUES('city','City',1,1);
    INSERT INTO civic_figures(id,name,gender,hometown_id,interests,portrait,next_day)
    VALUES('figure','Figure','F','city','["astronomy"]','{}','2026-01-01');`);
  const player = db.prepare("INSERT INTO players(id,role,player) VALUES(?,'batter',?)");
  for (let i = 0; i < 100; i++) player.run(`p${i}`, '{"interests":["astronomy"]}');
  player.run('none', '{"interests":[]}');
  applyMigrations(db);
  const favorites = db.prepare('SELECT * FROM player_civic_favorites ORDER BY player_id').all();
  expect(favorites.length).toBeGreaterThan(0);
  expect(favorites.length).toBeLessThan(100);
  expect(favorites.every((row) => row.figure_id === 'figure' && Number(row.affinity) === 4)).toBe(
    true,
  );
  expect(readPlayerCivicFavorites(db, 'none')).toEqual([]);
  applyMigrations(db);
  expect(db.prepare('SELECT * FROM player_civic_favorites ORDER BY player_id').all()).toEqual(
    favorites,
  );
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('initializes new players and refreshes favorites once through the season writer', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'player-civic-'));
  const install = openInstallation(directory);
  try {
    const db = install.worlds[0].database;
    initializeLeague(db, { seed: 2000, preset: 'short' });
    const interests = JSON.stringify(
      db
        .prepare('SELECT id FROM world_interests')
        .all()
        .map((row) => row.id),
    );
    db.prepare('UPDATE civic_figures SET interests=?').run(interests);
    let id = '';
    for (let i = 0; i < 10 && !id; i++) {
      const player = draftPlayer(db, { role: 'batter' });
      if (readPlayerCivicFavorites(db, player.id).length) id = player.id;
    }
    expect(id).not.toBe('');
    expect(readWorldPlayer(db, id)?.favoriteCivicFigures?.length).toBeGreaterThan(0);
    db.prepare(
      "UPDATE players SET player=json_set(player,'$.interests',json('[]')) WHERE id=?",
    ).run(id);
    const writer = createWriteQueue(join(directory, 'world.sqlite'));
    try {
      const complete = { contractSeasonId: 'continental-1', now: 1234 };
      await writer.write([complete]);
      expect(readPlayerCivicFavorites(db, id).length).toBeGreaterThan(0);
      await writer.write([
        {
          sql: "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) SELECT 'continental-1','[]',team_id FROM season_clubs WHERE season_id='continental-1' LIMIT 1",
          values: [],
        },
        complete,
      ]);
      expect(readPlayerCivicFavorites(db, id)).toEqual([]);
      db.prepare("UPDATE players SET player=json_set(player,'$.interests',json(?)) WHERE id=?").run(
        '["music"]',
        id,
      );
      await writer.write([complete]);
      expect(readPlayerCivicFavorites(db, id)).toEqual([]);
    } finally {
      await writer.close();
    }
  } finally {
    install.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
