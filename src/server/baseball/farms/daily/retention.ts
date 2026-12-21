import type { DatabaseSync } from 'node:sqlite';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';

/** Retain the physical-history source and receipts, not hidden pitch replay detail. */
export function compactFarmGame(db: DatabaseSync, gameId: string) {
  if (!db.isTransaction) throw new Error('Farm history pruning requires a writer transaction.');
  const row = db
    .prepare(
      `SELECT run.inputs FROM league_game_runs run
    JOIN league_game_results r ON r.game_id=run.game_id
    JOIN farm_final_receipts f ON f.game_id=run.game_id
    JOIN stats_receipts s ON s.game_id=run.game_id
    JOIN stats_pitching_milestone_receipts m ON m.game_id=run.game_id
    JOIN stats_situational_receipts q ON q.game_id=run.game_id
    WHERE run.game_id=? AND run.status='final' AND r.detail_retained=1`,
    )
    .get(gameId);
  if (!row) return;
  const frozen = JSON.parse(String(row.inputs)) as FrozenGame;
  if (!frozen.fixture) return;
  const club = (side: 'away' | 'home') => ({
    lineup: frozen.fixture[side].lineup.map(({ id, position }) => ({ id, position })),
    startingPitcher: { id: frozen.fixture[side].startingPitcher.id },
  });
  db.prepare("UPDATE league_game_runs SET inputs=?,snapshot='{}' WHERE game_id=?").run(
    JSON.stringify({ engine: frozen.engine, fixture: { away: club('away'), home: club('home') } }),
    gameId,
  );
  db.prepare('DELETE FROM league_game_events WHERE game_id=?').run(gameId);
  db.prepare('UPDATE league_game_results SET detail_retained=0 WHERE game_id=?').run(gameId);
}

/** Bounded cleanup of already committed finals from earlier releases. */
export function pruneFarmHistory(db: DatabaseSync, localDate: string) {
  if (!db.isTransaction) throw new Error('Farm history pruning requires a writer transaction.');
  const rows = db
    .prepare(
      `SELECT f.game_id FROM league_game_results r INDEXED BY results_with_replay
    CROSS JOIN farm_final_receipts f ON f.game_id=r.game_id
    WHERE f.local_date<=? AND r.detail_retained=1 ORDER BY f.local_date,f.game_id LIMIT 32`,
    )
    .all(localDate);
  for (const row of rows) compactFarmGame(db, String(row.game_id));
}
