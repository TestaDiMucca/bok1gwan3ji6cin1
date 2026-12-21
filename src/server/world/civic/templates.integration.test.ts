import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { openWorldCatalog } from '#server/world/lifecycle/catalog';
import { applyCivicExchange, prepareCivicExchange } from './templates.ts';

it('acknowledges exports only after catalog storage and preserves newer outbox entries', () => {
  using world = openLeagueDatabase();
  using catalog = openWorldCatalog();
  const payload = JSON.stringify({ id: 'one', version: 1, name: 'A', gender: 'F', origin: null });
  world.prepare('INSERT INTO civic_template_outbox VALUES(?,?,?)').run('one', payload, 1);
  const exchange = prepareCivicExchange(world, catalog, 'default');
  expect(catalog.prepare('SELECT id FROM civic_templates').get()?.id).toBe('one');
  const newer = JSON.stringify({ ...JSON.parse(payload), name: 'B' });
  world
    .prepare('UPDATE civic_template_outbox SET payload=?,created_at=2 WHERE id=?')
    .run(newer, 'one');
  applyCivicExchange(world, exchange);
  expect(world.prepare('SELECT payload FROM civic_template_outbox').get()?.payload).toBe(newer);
  applyCivicExchange(world, prepareCivicExchange(world, catalog, 'default'));
  expect(world.prepare('SELECT 1 FROM civic_template_outbox').get()).toBeUndefined();
  expect(
    JSON.parse(String(catalog.prepare('SELECT payload FROM civic_templates').get()?.payload)).name,
  ).toBe('B');
});
