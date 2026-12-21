import { setTimeout as wait } from 'node:timers/promises';
import type { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import type { DatabaseSync } from 'node:sqlite';
import { hasPendingWorldTime } from '#server/baseball/players/time/clock';
import { hasPendingCivicMonth } from '#server/world/civic/lifecycle';

export function startCityEconomyRunner(
  database: DatabaseSync,
  writer: ReturnType<typeof createWriteQueue>,
  now: () => number,
  onError: (error: unknown) => void,
  syncCivicTemplates?: () => Promise<void>,
) {
  const abort = new AbortController();
  const done = (async () => {
    while (!abort.signal.aborted) {
      let delay = untilNextYear(now());
      try {
        await writer.write([{ cityEconomy: { now: now() } }]);
        await syncCivicTemplates?.();
        if (hasPendingWorldTime(database, now()) || hasPendingCivicMonth(database, now()))
          delay = 100;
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
