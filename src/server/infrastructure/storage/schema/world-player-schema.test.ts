import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { applyMigrations } from '#server/infrastructure/storage/database';
import { migrations } from '#server/infrastructure/storage/migrations';
import { seedLegacyLeague } from '#server/infrastructure/storage/legacy-league-fixture';

it('unifies existing profiles, keeps stable signed identities and records unsigned collisions', () => {
  using db = new DatabaseSync(':memory:');
  applyMigrations(db, migrations.slice(0, 4));
  seedLegacyLeague(db, 2000);
  const migration = migrations.findIndex(
    (step) => typeof step === 'function' && step.name === 'migrateWorldPlayers',
  );
  applyMigrations(db, migrations.slice(0, migration));
  const originals = db.prepare('SELECT * FROM roster_players ORDER BY id').all();
  const [same, collision, retired] = originals;
  db.prepare('UPDATE roster_players SET retired=1,revision=7 WHERE id=?').run(retired.id);
  const unsigned = db.prepare(
    'INSERT INTO unsigned_players(id,role,player,revision,league_id) VALUES(?,?,?,?,?)',
  );
  unsigned.run(same.id, same.role, same.player, 9, 'continental');
  unsigned.run(
    collision.id,
    collision.role,
    JSON.stringify({ ...JSON.parse(String(collision.player)), name: 'Different Person' }),
    3,
    'continental',
  );
  unsigned.run(
    'world-prospect',
    'batter',
    JSON.stringify({ id: 'world-prospect', name: 'Prospect', quirks: [] }),
    2,
    'continental',
  );
  db.prepare(
    'INSERT INTO club_injuries(club_id,player_id,after_completed,games_out) VALUES(?,?,0,4)',
  ).run(same.team_id, same.id);
  const frozen = JSON.stringify({ playerId: same.id, profile: JSON.parse(String(same.player)) });
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors)
    VALUES('continental-1-regular-1-1',?,'{}',0,'live',1,'away',0,0,0,0,0,0)`,
  ).run(frozen);
  applyMigrations(db);
  applyMigrations(db);
  expect(db.prepare('SELECT count(*) AS total FROM players').get()?.total).toBe(
    originals.length + 2,
  );
  for (const row of originals)
    expect(
      JSON.parse(String(db.prepare('SELECT player FROM players WHERE id=?').get(row.id)?.player)),
    ).toMatchObject(JSON.parse(String(row.player)));
  expect(db.prepare('SELECT revision FROM players WHERE id=?').get(same.id)?.revision).toBe(10);
  expect(db.prepare('SELECT retired,revision FROM players WHERE id=?').get(retired.id)).toEqual({
    retired: 1,
    revision: 8,
  });
  expect(
    db
      .prepare('SELECT 1 FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(retired.id),
  ).toBeUndefined();
  const remapped = db
    .prepare('SELECT player_id FROM player_identity_remaps WHERE previous_id=?')
    .get(collision.id)!.player_id;
  const profile = JSON.parse(
    String(db.prepare('SELECT player FROM players WHERE id=?').get(remapped)?.player),
  );
  expect(profile).toMatchObject({ id: remapped, name: 'Different Person' });
  expect(remapped).not.toBe(collision.id);
  expect(db.prepare('SELECT inputs FROM league_game_runs').get()?.inputs).toBe(frozen);
  expect(db.prepare('SELECT player_id,games_out FROM player_injuries').get()).toEqual({
    player_id: same.id,
    games_out: 4,
  });
  expect(
    db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('roster_players','unsigned_players','club_injuries')",
      )
      .all(),
  ).toEqual([]);
  expect(
    db
      .prepare('PRAGMA table_info(players)')
      .all()
      .map(({ name }) => name),
  ).not.toContain('league_id');
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
