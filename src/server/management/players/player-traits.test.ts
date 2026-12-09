import { expect, it } from 'vitest';
import { playerTraitKeys } from '#models/player-profile';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { regenerateNeutralPlayerTraits } from './player-traits.ts';

it('fills legacy neutral and missing traits while preserving non-neutral profiles and unrelated fields', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const [legacy, edited] = db
    .prepare('SELECT id,team_id,player FROM roster_players ORDER BY id LIMIT 2')
    .all();
  const original = JSON.parse(String(legacy.player));
  const neutral = { strength: 0, speed: 0, reads: 0, riskAppetite: 0 };
  const customized = { ...neutral, composure: 0.25 };
  db.prepare("UPDATE roster_players SET player=json_set(player,'$.traits',json(?)) WHERE id=?").run(
    JSON.stringify(neutral),
    legacy.id,
  );
  db.prepare("UPDATE roster_players SET player=json_set(player,'$.traits',json(?)) WHERE id=?").run(
    JSON.stringify(customized),
    edited.id,
  );
  db.prepare("INSERT INTO unsigned_players (id,role,player) VALUES ('unsigned','batter',?)").run(
    JSON.stringify({ name: 'Unsigned' }),
  );

  expect(regenerateNeutralPlayerTraits(db, 279)).toBe(2);
  const saved = db.prepare('SELECT player,revision FROM roster_players WHERE id=?');
  const generated = JSON.parse(String(saved.get(legacy.id)?.player));
  expect(Object.keys(generated.traits)).toEqual([...playerTraitKeys]);
  expect(Object.values(generated.traits).some(Boolean)).toBe(true);
  expect(generated).toEqual({ ...original, traits: generated.traits });
  expect(saved.get(legacy.id)?.revision).toBe(1);
  expect(JSON.parse(String(saved.get(edited.id)?.player)).traits).toEqual(customized);
  expect(saved.get(edited.id)?.revision).toBe(0);
  expect(db.prepare('SELECT revision FROM teams WHERE id=?').get(legacy.team_id)?.revision).toBe(1);
  expect(
    JSON.parse(
      String(db.prepare("SELECT player FROM unsigned_players WHERE id='unsigned'").get()?.player),
    ).traits,
  ).toHaveProperty('composure');
  expect(regenerateNeutralPlayerTraits(db, 280)).toBe(0);
});
