import type { WriteStatement } from '#server/storage/write-queue';

export const retainedGamesPerLeague = 25;

// Every statement runs in the same transaction. The final update marks the games whose detail was removed.
export function pruneHistoryWrites(): WriteStatement[] {
  const expired = `
    WITH ranked AS (
      SELECT r.game_id, r.detail_retained, row_number() OVER (
        PARTITION BY s.league_id ORDER BY r.completed_at DESC, s.number DESC, g.slate DESC, g.calendar_slot DESC, g.id DESC
      ) AS age
      FROM league_game_results r JOIN season_schedule g ON g.id = r.game_id
      JOIN seasons s ON s.id = g.calendar_season_id
    )
    SELECT game_id FROM ranked WHERE detail_retained = 1 GROUP BY game_id HAVING min(age) > ?
  `;
  const values = [retainedGamesPerLeague];
  return [
    { sql: `DELETE FROM league_game_events WHERE game_id IN (${expired})`, values },
    {
      sql: `UPDATE league_game_runs SET snapshot = json_set(
        json_remove(snapshot, '$.latest', '$.lastBallInPlay', '$.atBat', '$.result.runnerPlays', '$.result.substitutions', '$.result.injuries'),
        '$.result.plays', json('[]'), '$.latest', NULL, '$.lastBallInPlay', NULL,
        '$.atBat', json_object('batterId', json_extract(snapshot, '$.position.batterId'), 'pitches', json('[]'))
      ) WHERE status = 'final' AND game_id IN (${expired})`,
      values,
    },
    {
      sql: `UPDATE league_game_results SET detail_retained = 0 WHERE game_id IN (${expired})`,
      values,
    },
  ];
}
