import type { DatabaseSync } from 'node:sqlite';

export const retainedGamesPerLeague = 25;

const expiredGames = `
  WITH ranked AS (
    SELECT r.game_id, r.detail_retained, row_number() OVER (
      PARTITION BY s.league_id ORDER BY r.completed_at DESC, s.number DESC, g.slate DESC, g.calendar_slot DESC, g.id DESC
    ) AS age
    FROM league_game_results r JOIN season_schedule g ON g.id = r.game_id
    JOIN seasons s ON s.id = g.calendar_season_id
  )
  SELECT game_id FROM ranked WHERE detail_retained = 1 GROUP BY game_id HAVING min(age) > ?
`;

/** Rank both calendars once. A shared game remains detailed while either retains it. */
export function pruneHistory(db: DatabaseSync, retain = retainedGamesPerLeague) {
  if (!db.isTransaction) throw new Error('History retention requires a writer transaction.');
  const ids = db
    .prepare(expiredGames)
    .all(retain)
    .map(({ game_id }) => game_id);
  if (!ids.length) return;
  const values = JSON.stringify(ids);
  const selected = 'SELECT value FROM json_each(?)';
  db.prepare(`DELETE FROM league_game_events WHERE game_id IN (${selected})`).run(values);
  db.prepare(
    `UPDATE league_game_runs SET snapshot = json_set(
    json_remove(snapshot, '$.latest', '$.lastBallInPlay', '$.atBat', '$.result.runnerPlays', '$.result.substitutions', '$.result.injuries'),
    '$.result.plays', json('[]'), '$.latest', NULL, '$.lastBallInPlay', NULL,
    '$.atBat', json_object('batterId', json_extract(snapshot, '$.position.batterId'), 'pitches', json('[]'))
  ) WHERE status = 'final' AND game_id IN (${selected})`,
  ).run(values);
  db.prepare(`UPDATE league_game_results SET detail_retained=0 WHERE game_id IN (${selected})`).run(
    values,
  );
}
