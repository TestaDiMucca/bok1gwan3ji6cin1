import { setTimeout as wait } from 'node:timers/promises';
import type { createWriteQueue } from '#server/storage/write-queue';

export function startCityEconomyRunner(
  writer: ReturnType<typeof createWriteQueue>,
  now: () => number,
  onError: (error: unknown) => void,
) {
  const abort = new AbortController();
  const done = (async () => {
    while (!abort.signal.aborted) {
      let delay = untilNextYear(now());
      try {
        await writer.write([{ cityEconomy: { now: now() } }]);
      } catch (error) {
        onError(error);
        delay = 60_000;
      }
      try {
        await wait(delay, undefined, { signal: abort.signal });
      } catch {
        return;
      }
    }
  })();
  return {
    close: async () => {
      abort.abort();
      await done;
    },
  };
}

function untilNextYear(now: number) {
  const year = new Date(now).getFullYear();
  // Check hourly for civic moves and host clock changes.
  return Math.max(1_000, Math.min(3_600_000, new Date(year + 1, 0, 1).getTime() - now));
}
