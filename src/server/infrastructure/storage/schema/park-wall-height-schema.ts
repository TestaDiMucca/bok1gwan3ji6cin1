import type { DatabaseSync } from 'node:sqlite';
import { generateWallHeights } from '#data/generation/park-wall-heights';

export function parkWallHeightSchema(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(world_parks)').all();
  if (!columns.some(({ name }) => name === 'wall_heights'))
    db.exec(
      'ALTER TABLE world_parks ADD COLUMN wall_heights TEXT CHECK(wall_heights IS NULL OR json_valid(wall_heights))',
    );
  const world = String(
    db.prepare('SELECT world_id FROM world_identity WHERE id=1').get()?.world_id ?? 'default',
  );
  const update = db.prepare(
    'UPDATE world_parks SET wall_heights=?,revision=revision+1 WHERE id=? AND wall_heights IS NULL',
  );
  for (const { id } of db.prepare('SELECT id FROM world_parks WHERE wall_heights IS NULL').all())
    update.run(JSON.stringify(generateWallHeights(world, String(id))), id);
}
