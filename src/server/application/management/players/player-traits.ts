import { randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { playerTraitKeys } from '#models/player-profile';
import { generatePlayerTraits } from '#server/world/seeding/players/roster';
import { inTransaction } from '#server/infrastructure/storage/database';

const neutral = playerTraitKeys
  .map((key) => `coalesce(player ->> '$.traits.${key}', 0) = 0`)
  .join(' AND ');

export function regenerateNeutralPlayerTraits(
  db: DatabaseSync,
  seed = randomInt(0, 2 ** 32),
): number {
  return inTransaction(db, () => {
    const clubs = new Set<string>();
    let updated = 0;
    {
      const players = db
        .prepare(
          `SELECT p.id,m.team_id FROM players p LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL WHERE p.retired=0 AND ${neutral}`,
        )
        .all();
      const write = db.prepare(`UPDATE players
        SET player=json_set(player, '$.traits', json_patch(coalesce(player -> '$.traits', '{}'), json(?))),
          revision=revision+1 WHERE id=?`);
      for (const { id, team_id } of players) {
        const traits = generatePlayerTraits(seed, String(id));
        // Keep the backfill idempotent even if all rounded draws are zero.
        const generated = Object.values(traits).some(Boolean)
          ? traits
          : { ...traits, composure: 0.01 };
        updated += Number(write.run(JSON.stringify(generated), id).changes);
        if (typeof team_id === 'string') clubs.add(team_id);
      }
    }
    const bump = db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?');
    clubs.forEach((id) => bump.run(id));
    return updated;
  });
}
