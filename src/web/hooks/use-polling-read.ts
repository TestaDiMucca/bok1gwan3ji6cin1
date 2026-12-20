import { useEffect, useRef, useState } from 'react';

type ReadState<T> =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: T | null };

function readFingerprint(value: unknown) {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry instanceof Map ? [...entry.entries()] : entry instanceof Set ? [...entry] : entry,
  );
}

export function usePollingRead<T>(
  read: (signal: AbortSignal) => Promise<T | null>,
  pollMs: number | null,
  resetOnReadChange = false,
) {
  const [record, setRecord] = useState<{
    read: typeof read;
    result: ReadState<T>;
    stale?: boolean;
    lastUpdated?: number;
  }>(() => ({
    read,
    result: { status: 'loading' },
  }));
  const result: ReadState<T> =
    !resetOnReadChange || record.read === read ? record.result : { status: 'loading' };
  const [attempt, setAttempt] = useState(0);
  const lastSuccess = useRef<{ read: typeof read; time: number; json: string } | undefined>(
    undefined,
  );

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let failures = 0;
    let inFlight = false;
    let refreshOnVisible = false;
    async function refresh() {
      if (inFlight || controller.signal.aborted || document.hidden) return;
      inFlight = true;
      try {
        const value = await read(controller.signal);
        failures = 0;
        if (!controller.signal.aborted) {
          const json = readFingerprint(value);
          const unchanged = lastSuccess.current?.read === read && lastSuccess.current.json === json;
          const time = Date.now();
          lastSuccess.current = { read, time, json };
          setRecord((previous) =>
            unchanged &&
            previous.read === read &&
            previous.result.status === 'ready' &&
            !previous.stale
              ? previous
              : { read, result: { status: 'ready', value }, lastUpdated: time },
          );
        }
      } catch {
        failures++;
        const lastUpdated = lastSuccess.current?.time;
        if (!controller.signal.aborted)
          setRecord((previous) =>
            previous.read === read && previous.result.status === 'ready'
              ? previous.stale
                ? previous
                : { ...previous, stale: true, lastUpdated }
              : { read, result: { status: 'error' } },
          );
      } finally {
        inFlight = false;
        if (!controller.signal.aborted && !document.hidden) {
          if (refreshOnVisible) {
            refreshOnVisible = false;
            void refresh();
          } else if (pollMs !== null || failures) {
            const interval = pollMs ?? 30_000;
            timer = window.setTimeout(
              refresh,
              Math.min(interval * 2 ** Math.min(failures, 3), Math.max(interval, 60_000)),
            );
          }
        }
      }
    }
    function visibilityChanged() {
      window.clearTimeout(timer);
      if (!document.hidden) {
        if (inFlight) refreshOnVisible = true;
        else void refresh();
      }
    }
    document.addEventListener('visibilitychange', visibilityChanged);
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [read, attempt, pollMs]);

  function retry() {
    setRecord((previous) =>
      previous?.read === read && previous.result.status === 'ready'
        ? previous
        : { read, result: { status: 'loading' } },
    );
    setAttempt((value) => value + 1);
  }

  function replace(value: T) {
    lastSuccess.current = { read, time: Date.now(), json: readFingerprint(value) };
    setRecord({ read, result: { status: 'ready', value }, lastUpdated: lastSuccess.current.time });
    setAttempt((value) => value + 1);
  }

  return {
    result,
    retry,
    replace,
    ...(record.read === read && record.stale ? { stale: true as const } : {}),
    ...(record.read === read && record.lastUpdated !== undefined
      ? { lastUpdated: record.lastUpdated }
      : {}),
    current: record.read === read,
  };
}
