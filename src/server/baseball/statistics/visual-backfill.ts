import { setImmediate as yieldLoop } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { inTransaction } from '#server/infrastructure/storage/database';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { VisualEvidence } from '#models/visual-stats';
import { rollupVisual } from './summaries/visual-rollup.ts';

export function visualPending(db: DatabaseSync) {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM league_game_results r JOIN stats_receipts s ON s.game_id=r.game_id
    LEFT JOIN visual_stats_receipts v ON v.game_id=r.game_id WHERE v.game_id IS NULL LIMIT 1`,
      )
      .get(),
  );
}

export async function backfillVisual(
  db: DatabaseSync,
  writer: Pick<ReturnType<typeof createWriteQueue>, 'write'> | undefined,
  signal: AbortSignal,
) {
  const row = db
    .prepare(
      `SELECT r.game_id,r.detail_retained,r.counts_stats,r.box_score,run.inputs
    FROM league_game_results r LEFT JOIN league_game_runs run ON run.game_id=r.game_id
    JOIN stats_receipts s ON s.game_id=r.game_id
    LEFT JOIN visual_stats_receipts v ON v.game_id=r.game_id
    WHERE v.game_id IS NULL ORDER BY r.completed_at,r.game_id LIMIT 1`,
    )
    .get();
  if (!row) return false;
  let evidence: VisualEvidence | undefined;
  if (row.inputs && row.detail_retained && row.counts_stats) {
    try {
      const playback = createLeaguePlayback(JSON.parse(String(row.inputs)) as FrozenGame);
      let frames = 0;
      while (playback.snapshot().status !== 'final' && frames++ < 30000 && !signal.aborted) {
        playback.advance();
        if (frames % 50 === 0) await yieldLoop();
      }
      const snapshot = playback.snapshot();
      if (
        snapshot.status === 'final' &&
        JSON.stringify({ away: snapshot.result.away, home: snapshot.result.home }) ===
          String(row.box_score)
      )
        evidence = playback.visualStats();
    } catch {
      // Incompatible games have no verified visual evidence.
    }
  }
  if (signal.aborted) return false;
  const gameId = String(row.game_id);
  if (writer) await writer.write([{ statsVisual: { gameId, evidence } }]);
  else inTransaction(db, () => rollupVisual(db, gameId, evidence));
  return true;
}
