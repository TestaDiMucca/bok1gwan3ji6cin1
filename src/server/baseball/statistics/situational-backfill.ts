import { setImmediate as yieldLoop } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { inTransaction } from '#server/infrastructure/storage/database';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { rollupSituational } from './summaries/situational-rollup.ts';

/** Replays retained games outside the SQLite writer; old pruned games use their final pitching box. */
export async function backfillSituational(
  db: DatabaseSync,
  writer: Pick<ReturnType<typeof createWriteQueue>, 'write'> | undefined,
  signal: AbortSignal,
) {
  const row = db
    .prepare(
      `SELECT r.game_id,r.detail_retained,r.counts_stats,r.box_score,run.inputs
    FROM league_game_results r JOIN league_game_runs run ON run.game_id=r.game_id
    JOIN stats_receipts s ON s.game_id=r.game_id
    LEFT JOIN stats_situational_receipts receipt ON receipt.game_id=r.game_id
    WHERE receipt.game_id IS NULL ORDER BY r.completed_at,r.game_id LIMIT 1`,
    )
    .get();
  if (!row) return false;
  let totals: ReturnType<ReturnType<typeof createLeaguePlayback>['situationalStats']>;
  if (row.detail_retained && row.counts_stats) {
    try {
      const playback = createLeaguePlayback(JSON.parse(String(row.inputs)) as FrozenGame);
      let frames = 0;
      while (playback.snapshot().status !== 'final' && frames++ < 30000 && !signal.aborted) {
        playback.advance();
        if (frames % 50 === 0) await yieldLoop();
      }
      const snapshot = playback.snapshot();
      if (snapshot.status === 'final') {
        const box = JSON.parse(String(row.box_score));
        if (
          JSON.stringify({ away: snapshot.result.away, home: snapshot.result.home }) ===
          JSON.stringify(box)
        )
          totals = playback.situationalStats();
      }
    } catch {
      // Old frozen engines or inputs may no longer be replayable; retain their box-score credits.
    }
  }
  if (signal.aborted) return false;
  const gameId = String(row.game_id);
  if (writer) await writer.write([{ statsSituational: { gameId, totals } }]);
  else inTransaction(db, () => rollupSituational(db, gameId, totals));
  return true;
}
