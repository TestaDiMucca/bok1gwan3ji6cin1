import type { DatabaseSync } from 'node:sqlite';
import {
  generateDhTraining,
  generateSecondaryPositions,
} from '#data/generation/secondary-positions';
import { inTransaction } from '#server/infrastructure/storage/database';

export function backfillSecondaryPositions(db: DatabaseSync): number {
  return inTransaction(db, () => {
    const clubs = new Set<string>();
    const updated = backfill(db, clubs);
    const bump = db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?');
    clubs.forEach((id) => bump.run(id));
    return updated;
  });
}

function backfill(db: DatabaseSync, clubs: Set<string>) {
  const untouchedDraft =
    "OR (m.player_id IS NULL AND p.revision=0 AND json_type(player, '$.secondaryPositions')='array' AND json_array_length(player, '$.secondaryPositions')=0)";
  const players = db
    .prepare(
      `SELECT p.id,m.team_id,
    player ->> '$.position' AS position, player ->> '$.throws' AS throws, player ->> '$.age' AS age FROM players p LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE p.role='batter' AND p.retired=0
      AND ((coalesce(json_type(player, '$.trainedPositions'), 'null')='null'
        AND (coalesce(json_type(player, '$.secondaryPositions'), 'null')='null' ${untouchedDraft}))
        OR (player ->> '$.position'='DH' AND p.revision=0
          AND coalesce(json_array_length(player, '$.trainedPositions'),0)=0
          AND coalesce(json_array_length(player, '$.secondaryPositions'),0)=0))`,
    )
    .all();
  const write = db.prepare(
    `UPDATE players SET player=json_set(player, '$.secondaryPositions', json(?)),revision=revision+1 WHERE id=?`,
  );
  const writeDh =
    db.prepare(`UPDATE players SET player=json_set(player, '$.trainedPositions', json(?), '$.secondaryPositions', json(?)),
    revision=revision+1 WHERE id=?`);
  let updated = 0;
  for (const player of players) {
    const dh = player.position === 'DH';
    const positions = dh
      ? generateDhTraining(String(player.id), player.age, player.throws)
      : generateSecondaryPositions(String(player.id), player.position, player.throws);
    if (!positions.length) continue;
    const data = JSON.stringify(positions);
    updated += Number(
      (dh ? writeDh.run(data, data, player.id) : write.run(data, player.id)).changes,
    );
    if (typeof player.team_id === 'string') clubs.add(player.team_id);
  }
  return updated;
}
