import type { DatabaseSync } from 'node:sqlite';

/** The result carries the frozen acting identity and only its post-handoff moves. */
export function recordCoachCredits(db: DatabaseSync, gameId: string) {
  const row = db
    .prepare('SELECT manager_moves FROM league_game_results WHERE game_id=?')
    .get(gameId);
  if (!row?.manager_moves) return;
  const moves = JSON.parse(String(row.manager_moves)) as {
    acting?: { side: string; coachId: string; moves: unknown }[];
  };
  const insert = db.prepare(
    'INSERT INTO coach_game_credits VALUES(?,?,?,?) ON CONFLICT DO NOTHING',
  );
  for (const entry of moves.acting ?? [])
    insert.run(gameId, entry.side, entry.coachId, JSON.stringify(entry.moves));
}
