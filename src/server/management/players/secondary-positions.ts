import type { DatabaseSync } from 'node:sqlite';
import {
  generateDhTraining,
  generateSecondaryPositions,
} from '#data/generation/secondary-positions';
import { inTransaction } from '#server/storage/database';

export function backfillSecondaryPositions(db: DatabaseSync): number {
  return inTransaction(db, () => {
    const clubs = new Set<string>();
    const updated = backfill(db, 'roster_players', clubs) + backfill(db, 'unsigned_players', clubs);
    const bump = db.prepare('UPDATE teams SET revision=revision+1 WHERE id=?');
    clubs.forEach((id) => bump.run(id));
    return updated;
  });
}

function backfill(
  db: DatabaseSync,
  table: 'roster_players' | 'unsigned_players',
  clubs: Set<string>,
) {
  const signed = table === 'roster_players';
  // Early unsigned drafts saved an empty array by default. Keep explicit
  // training on signed players and on unsigned players edited after drafting.
  const untouchedDraft = signed
    ? ''
    : "OR (revision=0 AND json_type(player, '$.secondaryPositions')='array' AND json_array_length(player, '$.secondaryPositions')=0)";
  const players = db
    .prepare(
      `SELECT id,${signed ? 'team_id' : 'NULL AS team_id'},
    player ->> '$.position' AS position, player ->> '$.throws' AS throws, player ->> '$.age' AS age FROM ${table}
    WHERE role='batter' ${signed ? 'AND retired=0' : ''}
      AND ((coalesce(json_type(player, '$.trainedPositions'), 'null')='null'
        AND (coalesce(json_type(player, '$.secondaryPositions'), 'null')='null' ${untouchedDraft}))
        OR (player ->> '$.position'='DH' AND revision=0
          AND coalesce(json_array_length(player, '$.trainedPositions'),0)=0
          AND coalesce(json_array_length(player, '$.secondaryPositions'),0)=0))`,
    )
    .all();
  const write = db.prepare(
    `UPDATE ${table} SET player=json_set(player, '$.secondaryPositions', json(?)),revision=revision+1 WHERE id=?`,
  );
  const writeDh =
    db.prepare(`UPDATE ${table} SET player=json_set(player, '$.trainedPositions', json(?), '$.secondaryPositions', json(?)),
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
