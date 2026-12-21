import { expect, it } from 'vitest';
import { WorldMapValidationError } from '#errors/custom-errors';
import { runAdminTask } from './admin-runner.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createWorldReads } from './world-reads.ts';
import { executePreview } from './previews.ts';

it('returns worker results and restores validation errors across the channel', async () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g id="land"><polygon points="20,20 920,20 920,460 20,460"/></g></svg>';
  const result = await runAdminTask({ kind: 'map', svg });
  expect(result.land).toHaveLength(1);
  await expect(
    runAdminTask({ kind: 'map', svg: svg.replace('id="land"', 'id="other"') }),
  ).rejects.toBeInstanceOf(WorldMapValidationError);
});

it('serves both world projections and sees committed changes on the next request', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'world-read-worker-'));
  const db = openLeagueDatabase(directory);
  const reads = createWorldReads(db, directory);
  try {
    const [spectator, management] = await Promise.all([reads.load(false), reads.load(true)]);
    expect(spectator).not.toHaveProperty('pools');
    expect(management).toHaveProperty('pools');
    expect(await reads.preview({ kind: 'options' })).toMatchObject({ cities: [], parks: [] });
    const preview = {
      kind: 'creation',
      input: { id: 'worker-preview', template: 'empty', seed: 42 },
    } as const;
    expect(await reads.preview(preview)).toEqual(executePreview(db, preview));
    await expect(reads.preview({ kind: 'bulk', count: '0' })).rejects.toMatchObject({
      statusCode: 400,
    });
    db.prepare('UPDATE world_settings SET name=? WHERE id=1').run('Updated world');
    expect((await reads.load(false)).name).toBe('Updated world');
    await reads.close();
    await expect(reads.load(false)).rejects.toThrow('closed');
  } finally {
    await reads.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
