import type { DatabaseSync } from 'node:sqlite';
import { publicHeadlinePlayerName } from '#server/world/news/headlines';

export function readHonors(db: DatabaseSync, playerId?: string) {
  const honors = db
    .prepare(
      `SELECT cutoff,category,player_id,json_group_array(scope) AS scopes
    FROM world_honors WHERE (? IS NULL OR player_id=?) GROUP BY cutoff,category,player_id
    ORDER BY cutoff DESC,category,player_id`,
    )
    .all(playerId ?? null, playerId ?? null)
    .map((r) => ({
      cutoff: Number(r.cutoff),
      category: String(r.category),
      playerId: String(r.player_id),
      name: publicHeadlinePlayerName(db, String(r.player_id)) ?? 'Unknown player',
      scopes: JSON.parse(String(r.scopes)) as string[],
    }));
  const hall = db
    .prepare(
      `SELECT cutoff,player_id FROM hall_inductions WHERE (? IS NULL OR player_id=?)
    ORDER BY cutoff DESC,player_id`,
    )
    .all(playerId ?? null, playerId ?? null)
    .map((r) => ({
      cutoff: Number(r.cutoff),
      playerId: String(r.player_id),
      name: publicHeadlinePlayerName(db, String(r.player_id)) ?? 'Unknown player',
    }));
  return { honors, hall };
}
