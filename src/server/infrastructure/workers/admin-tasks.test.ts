import { expect, it } from 'vitest';
import { WorldMapValidationError } from '#errors/custom-errors';
import { executeAdminTask } from './admin-tasks.ts';

it('parses map tasks directly and preserves validation previews', async () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g id="land"><polygon points="20,20 920,20 920,460 20,460"/></g></svg>';
  expect((await executeAdminTask({ kind: 'map', svg })).land).toHaveLength(1);
  await expect(
    executeAdminTask({ kind: 'map', svg: svg.replace('id="land"', 'id="other"') }),
  ).rejects.toBeInstanceOf(WorldMapValidationError);
});
