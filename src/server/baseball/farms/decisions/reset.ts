import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

/** Keep completed roster moves while releasing their game-based replay keys. */
export function resetFarmDecisionReceipts(db: DatabaseSync, seasons: readonly string[]) {
  if (!db.isTransaction) throw new Error('Farm decision reset requires a transaction.');
  const ids = JSON.stringify(seasons);
  const games = `SELECT id FROM scheduled_games WHERE season_id IN (SELECT value FROM json_each(?))
    OR away_season_id IN (SELECT value FROM json_each(?))`;
  const prefix = `reroll-history/${randomUUID()}/`;
  db.prepare(
    `UPDATE farm_move_receipts SET operation_key=? || operation_key WHERE operation_key IN (
    SELECT 'farm-decision:' || parent_team_id || ':' || source_game_id || ':' || phase FROM farm_decision_receipts WHERE source_game_id IN (${games})
    UNION SELECT 'farm-vacancy:' || parent_team_id || ':' || source_game_id || ':' || phase FROM farm_decision_receipts WHERE source_game_id IN (${games})
    UNION SELECT 'farm-reserve:' || parent_team_id || ':' || source_game_id || ':' || phase FROM farm_decision_receipts WHERE source_game_id IN (${games})
  )`,
  ).run(prefix, ids, ids, ids, ids, ids, ids);
  db.prepare(`DELETE FROM farm_decision_receipts WHERE source_game_id IN (${games})`).run(ids, ids);
  db.prepare(
    'DELETE FROM manager_callup_forms WHERE season_id IN (SELECT value FROM json_each(?))',
  ).run(ids);
}
