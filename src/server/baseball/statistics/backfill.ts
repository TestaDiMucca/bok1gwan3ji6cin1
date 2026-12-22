import { backfillVisual, visualPending } from './visual-backfill.ts';
import { parkEvidencePending } from './public/park-evidence.ts';
import { backfillSituational } from './situational-backfill.ts';
import { setImmediate as yieldLoop, setTimeout as sleep } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { inTransaction } from '#server/infrastructure/storage/database';
import { backfillManagerStats } from '#server/baseball/league/managers/summary';
import { backfill } from './summaries/rollup.ts';
import { backfillCurrentHitting } from '#server/baseball/league/streaks/current-hitting';
import { backfillExtraStreaks } from '#server/baseball/league/streaks/current-extra';
import { backfillRecords, recordsPending } from '#server/baseball/records/season';

export function startStatsBackfill(
  db: DatabaseSync,
  writer: Pick<ReturnType<typeof createWriteQueue>, 'write'> | undefined,
  onError: (error: unknown) => void,
  onInfo: (fields: Record<string, unknown>, message: string) => void = () => {},
) {
  const abort = new AbortController();
  let started = false;
  let complete = false;
  let batches = 0;
  const done = run();
  async function run() {
    await yieldLoop();
    while (!abort.signal.aborted) {
      if (!hasPendingWork()) {
        if (started) {
          complete = true;
          onInfo(
            { job: 'statistics-backfill', event: 'completed', batches },
            'Statistics backfill completed.',
          );
        }
        return;
      }
      if (!started) {
        started = true;
        onInfo({ job: 'statistics-backfill', event: 'started' }, 'Statistics backfill started.');
      }
      try {
        if (writer) await writer.write([{ statsBackfill: 50 }]);
        else
          inTransaction(db, () => {
            backfill(db, 50);
            backfillManagerStats(db, 50);
            backfillCurrentHitting(db);
            backfillExtraStreaks(db);
            if (db.prepare('SELECT ready FROM stats_progress WHERE singleton=1').get()?.ready)
              backfillRecords(db);
          });
        await backfillSituational(db, writer, abort.signal);
        await backfillVisual(db, writer, abort.signal);
        batches++;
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
    function hasPendingWork() {
      return Boolean(
        visualPending(db) ||
        parkEvidencePending(db) ||
        recordsPending(db) ||
        !db.prepare('SELECT ready FROM stats_progress WHERE singleton=1').get()?.ready ||
        !db.prepare('SELECT ready FROM stats_hitting_backfill WHERE singleton=1').get()?.ready ||
        !db.prepare('SELECT ready FROM stats_extra_streak_backfill WHERE singleton=1').get()
          ?.ready ||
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
          .get() ||
        db
          .prepare(
            'SELECT 1 FROM league_game_results r LEFT JOIN stats_fielding_receipts f ON f.game_id=r.game_id WHERE f.game_id IS NULL LIMIT 1',
          )
          .get(),
      );
    }
  }
  return {
    close: async () => {
      abort.abort();
      await done;
      if (started && !complete)
        onInfo(
          { job: 'statistics-backfill', event: 'stopped', batches },
          'Statistics backfill stopped.',
        );
    },
  };
}
