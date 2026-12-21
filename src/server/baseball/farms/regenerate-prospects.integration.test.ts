import { expect, it } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { provisionPendingDefaultFarms } from './provisioning/default-farms.ts';
import { farmsWithHiddenProspects, regenerateFarmProspects } from './regenerate-prospects.ts';

it('regenerates only hidden active prospects on the selected farm', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 63, preset: 'short' });
  while (provisionPendingDefaultFarms(db, { farmLimit: 10, playerBatchSize: 25 }) > 0) {
    // Complete the small fixture's farm provisioning.
  }
  const parent = 'north-1';
  const farm = `farm:${parent}`;
  const ids = db
    .prepare(
      'SELECT player_id AS id FROM player_memberships WHERE team_id=? AND ended_at IS NULL ORDER BY player_id',
    )
    .all(farm)
    .map((row) => String(row.id));
  expect(ids.length).toBeGreaterThan(1);
  expect(farmsWithHiddenProspects(db)).toContainEqual({ parentId: parent, farmId: farm });
  db.prepare('UPDATE players SET public_known=1 WHERE id=?').run(ids[0]);
  const before = db.prepare('SELECT id,player,revision FROM players ORDER BY id').all();
  const memberships = db.prepare('SELECT * FROM player_memberships ORDER BY id').all();
  const result = regenerateFarmProspects(db, parent, farm);
  expect(result.updated).toBe(ids.length - 1);
  const after = db.prepare('SELECT id,player,revision FROM players ORDER BY id').all();
  const eligible = new Set(ids.slice(1));
  for (let index = 0; index < before.length; index++) {
    const original = before[index];
    const updated = after[index];
    if (eligible.has(String(original.id))) {
      expect(updated.revision).toBe(Number(original.revision) + 1);
      expect(updated.player).not.toBe(original.player);
    } else expect(updated).toEqual(original);
  }
  expect(db.prepare('SELECT * FROM player_memberships ORDER BY id').all()).toEqual(memberships);
  expect(() => regenerateFarmProspects(db, parent, 'another-farm')).toThrow();
  db.prepare(
    'UPDATE players SET public_known=1 WHERE id IN (SELECT player_id FROM player_memberships WHERE team_id=? AND ended_at IS NULL)',
  ).run(farm);
  expect(farmsWithHiddenProspects(db).some((entry) => entry.farmId === farm)).toBe(false);
});
