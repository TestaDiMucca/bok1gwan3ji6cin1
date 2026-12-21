import { lineupPreparationNeeded } from '#server/baseball/simulation/scrub/planning/lineups';
import { setTimeout as sleep, setImmediate as yieldLoop } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { pitchDelay } from '#server/baseball/simulation/games/pacing';
import { readScrubGame, readScrubSettings } from './repository.ts';
import { latestSlot } from './slots.ts';

type Writer = Pick<ReturnType<typeof createWriteQueue>, 'write'>;
export interface ScrubPacing {
  readonly now: () => number;
  readonly pitchMs: () => number;
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}
/** One task per world, including recovery. Every visible frame is a committed checkpoint. */
export function startScrubRunner(
  db: DatabaseSync,
  writer: Writer,
  pacing: ScrubPacing,
  onError: (error: unknown) => void,
  onInfo: (fields: Record<string, unknown>, message: string) => void = () => {},
) {
  const abort = new AbortController();
  const wait = (ms: number) =>
    pacing.wait ? pacing.wait(ms, abort.signal) : sleep(ms, undefined, { signal: abort.signal });
  let failed = false;
  const done = run();
  async function run() {
    while (!abort.signal.aborted) {
      try {
        const game = readScrubGame(db);
        if (game?.snapshot.status === 'playing') await play(game);
        else if (game && !game.applied)
          await writer.write([{ scrub: { kind: 'finalize', id: game.id } }]);
        else if (latestSlot(readScrubSettings(db), pacing.now())) {
          const previousId = game?.id;
          await writer.write([{ scrub: { kind: 'claim', now: pacing.now() } }]);
          const claimed = readScrubGame(db);
          if (claimed?.snapshot.status === 'playing' && claimed.id !== previousId)
            onInfo(
              { job: 'scrub-game', event: 'started', gameId: claimed.id },
              'Scrub game started.',
            );
        } else if (lineupPreparationNeeded(db, readScrubSettings(db), pacing.now()))
          await writer.write([{ scrub: { kind: 'prepare', now: pacing.now() } }]);
        else await wait(250);
        failed = false;
      } catch (error) {
        if (abort.signal.aborted) return;
        failed = true;
        onError(error);
        try {
          await wait(1000);
        } catch {
          return;
        }
      }
    }
  }
  async function play(saved: NonNullable<ReturnType<typeof readScrubGame>>) {
    const playback = createPlayback(saved.frozen);
    let cursor = 0;
    while (cursor < saved.cursor) {
      if (abort.signal.aborted) return;
      if (playback.snapshot().status === 'final')
        throw new Error('Scrub replay ended before its saved cursor.');
      playback.advance();
      cursor++;
      if (cursor % 64 === 0) await yieldLoop();
    }
    if (JSON.stringify(playback.snapshot()) !== JSON.stringify(saved.snapshot))
      throw new Error('Scrub replay does not match its committed checkpoint.');
    while (!abort.signal.aborted && playback.snapshot().status === 'playing') {
      const previous = cursor;
      const batch = pacing.pitchMs() === 0 ? 16 : 1;
      for (let i = 0; i < batch && playback.snapshot().status === 'playing'; i++) {
        playback.advance();
        cursor++;
      }
      const snapshot = playback.snapshot();
      await writer.write([
        { scrub: { kind: 'checkpoint', id: saved.id, previous, cursor, snapshot } },
      ]);
      if (lineupPreparationNeeded(db, readScrubSettings(db), pacing.now()))
        await writer.write([{ scrub: { kind: 'prepare', now: pacing.now() } }]);
      if (snapshot.status === 'playing') await wait(pitchDelay(pacing.pitchMs(), snapshot));
    }
    if (!abort.signal.aborted && playback.snapshot().status === 'final')
      onInfo(
        { job: 'scrub-game', event: 'completed', gameId: saved.id, cursor },
        'Scrub game completed.',
      );
  }
  return {
    failed: () => failed,
    close: async () => {
      abort.abort();
      await done;
    },
  };
}
