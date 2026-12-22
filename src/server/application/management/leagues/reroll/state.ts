import type { DatabaseSync } from 'node:sqlite';

export function readLeagueReroll(db: DatabaseSync, leagueId: string) {
  const row = db
    .prepare(
      `SELECT id,state,error FROM league_rerolls r WHERE state<>'complete'
    AND EXISTS(SELECT 1 FROM json_each(r.league_ids) WHERE value=?) ORDER BY created_at DESC LIMIT 1`,
    )
    .get(leagueId);
  return row
    ? {
        id: String(row.id),
        state: String(row.state),
        error: row.error == null ? null : String(row.error),
      }
    : null;
}
