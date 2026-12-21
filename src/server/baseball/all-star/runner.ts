import { setTimeout as sleep, setImmediate as yieldLoop } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { createWriteQueue, WriteOperation } from '#server/infrastructure/storage/write-queue';
import { pitchDelay } from '#server/baseball/simulation/games/pacing';
import { readAllStarWork, replayAllStar } from './playback.ts';

export function startAllStarRunner(
  db: DatabaseSync,
  writer: Pick<ReturnType<typeof createWriteQueue>, 'write'>,
  pitchMs: (league: string) => number,
  onError: (error: unknown) => void,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = (ms, signal) =>
    sleep(ms, undefined, { signal }),
) {
  const abort = new AbortController();
  const tasks = new Map<string, Promise<void>>();
  const done = discover();
  async function discover() {
    while (!abort.signal.aborted) {
      for (const game of readAllStarWork(db)) {
        if (tasks.has(game.id)) continue;
        const task = play(game)
          .catch((error: unknown) => {
            if (!abort.signal.aborted) onError(error);
          })
          .finally(() => tasks.delete(game.id));
        tasks.set(game.id, task);
      }
      try {
        await sleep(1000, undefined, { signal: abort.signal });
      } catch {
        return;
      }
    }
  }
  async function play(game: ReturnType<typeof readAllStarWork>[number]) {
    if (game.status === 'pending') {
      await writer.write([{ allStarRetry: game.id }]);
      return;
    }
    if (!game.frozen || !game.snapshot) throw new Error('All-Star checkpoint is unavailable.');
    const playback = replayAllStar(game.frozen, game.cursor, game.snapshot);
    let cursor = game.cursor;
    while (!abort.signal.aborted && playback.snapshot().status !== 'final') {
      if (
        !db
          .prepare(
            `SELECT 1 FROM all_star_games a JOIN seasons s ON s.id=a.season_id
        WHERE a.id=? AND a.status='playing' AND s.playback_paused=0`,
          )
          .get(game.id)
      )
        return;
      const previous = cursor;
      const events: WriteOperation[] = [];
      const delay = pitchMs(game.league);
      const batch = delay === 0 ? 16 : 1;
      for (let i = 0; i < batch && playback.snapshot().status !== 'final'; i++) {
        const event = playback.advance();
        cursor++;
        if (event)
          events.push({
            sql: 'INSERT INTO all_star_events(game_id,sequence,event) VALUES(?,?,?)',
            values: [game.id, event.sequence, JSON.stringify(event)],
          });
      }
      const snapshot = playback.snapshot();
      const writes: WriteOperation[] = [
        {
          sql: `UPDATE all_star_games SET cursor=?,status=?,snapshot=?
          WHERE id=? AND cursor=? AND status='playing'`,
          values: [cursor, snapshot.status, JSON.stringify(snapshot), game.id, previous],
          expectChanges: 1,
        },
        ...events,
      ];
      if (cursor > 5000)
        writes.push({
          sql: 'DELETE FROM all_star_events WHERE game_id=? AND sequence<=?',
          values: [game.id, cursor - 5000],
        });
      if (snapshot.status === 'final')
        writes.push({
          sql: `DELETE FROM all_star_events WHERE game_id IN (
          SELECT a.id FROM all_star_games a JOIN seasons s ON s.id=a.season_id
          WHERE s.league_id=(SELECT league_id FROM seasons WHERE id=(SELECT season_id FROM all_star_games WHERE id=?))
          AND a.status='final' ORDER BY s.number DESC LIMIT -1 OFFSET 10)`,
          values: [game.id],
        });
      await writer.write(writes);
      if (snapshot.status !== 'final') {
        if (delay) await wait(pitchDelay(delay, snapshot), abort.signal);
        else await yieldLoop();
      }
    }
  }
  return {
    close: async () => {
      abort.abort();
      await done;
      await Promise.all(tasks.values());
    },
  };
}
