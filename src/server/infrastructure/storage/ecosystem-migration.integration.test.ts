import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { applyMigrations } from './database.ts';
import { migrations } from './migrations.ts';
import { ecosystemSchema } from './schema/ecosystem-schema.ts';

it('migrates existing players and leagues without rewriting assignments or awards', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, migrations.indexOf(ecosystemSchema)));
  initializeLeague(db, { seed: 25, preset: 'short' });
  const player = String(
    db.prepare('SELECT player_id FROM player_memberships ORDER BY player_id LIMIT 1').get()!
      .player_id,
  );
  db.prepare('UPDATE player_memberships SET ended_at=1 WHERE player_id=? AND ended_at IS NULL').run(
    player,
  );
  db.prepare(
    "UPDATE player_contracts SET status='expired' WHERE player_id=? AND status='active'",
  ).run(player);
  db.prepare(
    "INSERT INTO season_awards VALUES('continental-1','test','test','player',?,'{}','{}',NULL)",
  ).run(player);
  const snapshot = () => ({
    members: db.prepare('SELECT * FROM player_memberships ORDER BY id').all(),
    awards: db.prepare('SELECT * FROM season_awards ORDER BY season_id,category,slot').all(),
    seasons: db.prepare('SELECT id,rules FROM seasons ORDER BY id').all(),
  });
  const before = snapshot();
  applyMigrations(db);
  expect(snapshot()).toEqual(before);
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM players p WHERE NOT EXISTS (SELECT 1 FROM player_ecosystems e WHERE e.player_id=p.id AND e.ecosystem='men')",
      )
      .get()?.n,
  ).toBe(0);
  expect(
    db.prepare('SELECT ecosystem FROM player_ecosystems WHERE player_id=?').get(player)?.ecosystem,
  ).toBe('men');
  expect(db.prepare("SELECT count(*) AS n FROM seasons WHERE ecosystem<>'men'").get()?.n).toBe(0);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
