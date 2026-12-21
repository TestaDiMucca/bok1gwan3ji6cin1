import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createWorldReads } from './world-reads.ts';

it('keeps management settings out of the spectator projection', async () => {
  using db = openLeagueDatabase();
  const reads = createWorldReads(db);
  const spectator = await reads.load(false);
  const management = await reads.load(true);
  expect(spectator).not.toHaveProperty('pools');
  expect(spectator).not.toHaveProperty('interests');
  expect(management).toHaveProperty('pools');
  expect(management).toHaveProperty('interests');
  expect(management.cities).toEqual(spectator.cities);
  await reads.close();
});
