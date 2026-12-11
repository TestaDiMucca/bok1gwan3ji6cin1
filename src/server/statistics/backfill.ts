import { backfillSituational } from './situational-backfill.ts';
import { setImmediate as yieldLoop, setTimeout as sleep } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { createWriteQueue } from '#server/storage/write-queue';
import { inTransaction } from '#server/storage/database';
import { backfillManagerStats } from '#server/league/managers/summary';
import { backfill } from './summaries/rollup.ts';

export function startStatsBackfill(
  db: DatabaseSync,
  writer: Pick<ReturnType<typeof createWriteQueue>, 'write'> | undefined,
  onError: (error: unknown) => void,
) {
  const abort = new AbortController();
  const done = run();
  async function run() {
    while (
      !abort.signal.aborted &&
      (!db.prepare('SELECT ready FROM stats_progress WHERE singleton=1').get()?.ready ||
        db
          .prepare(
            'SELECT 1 FROM league_game_results r LEFT JOIN manager_stats_receipts m ON m.game_id=r.game_id WHERE m.game_id IS NULL LIMIT 1',
          )
          .get() ||
        db
          .prepare(
            'SELECT 1 FROM league_game_results r JOIN stats_receipts s ON s.game_id=r.game_id LEFT JOIN stats_situational_receipts x ON x.game_id=r.game_id WHERE x.game_id IS NULL LIMIT 1',
          )
          .get() ||
        db
          .prepare(
            'SELECT 1 FROM league_game_results r LEFT JOIN stats_pitching_milestone_receipts m ON m.game_id=r.game_id WHERE m.game_id IS NULL LIMIT 1',
          )
          .get())
    ) {
      try {
        if (writer) await writer.write([{ statsBackfill: 50 }]);
        else
          inTransaction(db, () => {
            backfill(db, 50);
            backfillManagerStats(db, 50);
          });
        await backfillSituational(db, writer, abort.signal);
        await yieldLoop();
      } catch (error) {
        if (abort.signal.aborted) return;
        onError(error);
        try {
          await sleep(1000, undefined, { signal: abort.signal });
        } catch {
          return;
        }
      }
    }
  }
  return {
    close: async () => {
      abort.abort();
      await done;
    },
  };
}
