import { randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { generateClubColors } from '#data/generation/club-colors';
import { randomFor } from '#helpers/generation/selection';
import { inTransaction } from '#server/infrastructure/storage/database';

export function regenerateClubColors(db: DatabaseSync, seed = randomInt(0, 2 ** 32)) {
  return inTransaction(db, () => {
    const clubs = db.prepare('SELECT id FROM teams ORDER BY id').all();
    const update = db.prepare(
      'UPDATE teams SET primary_color=?,secondary_color=?,revision=revision+1 WHERE id=?',
    );
    for (const { id } of clubs) {
      const { primaryColor, secondaryColor } = generateClubColors(
        randomFor(seed, `club-colors/${id}`),
      );
      update.run(primaryColor, secondaryColor, id);
    }
    return clubs.length;
  });
}
