import { useEffect, useState } from 'react';

type ReadState<T> =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: T | null };

export function usePollingRead<T>(
  read: (signal: AbortSignal) => Promise<T | null>,
  pollMs: number,
  resetOnReadChange = false,
) {
  const [record, setRecord] = useState<{ read: typeof read; result: ReadState<T> }>(() => ({
    read,
    result: { status: 'loading' },
  }));
  const result: ReadState<T> =
    !resetOnReadChange || record.read === read ? record.result : { status: 'loading' };
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    function refresh() {
      void read(controller.signal)
        .then(
          (value) => {
            if (!controller.signal.aborted) setRecord({ read, result: { status: 'ready', value } });
          },
          () => {
            if (!controller.signal.aborted)
              setRecord((previous) =>
                previous.read === read && previous.result.status === 'ready'
                  ? previous
                  : { read, result: { status: 'error' } },
              );
          },
        )
        .finally(() => {
          if (!controller.signal.aborted) timer = window.setTimeout(refresh, pollMs);
        });
    }
    refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [read, attempt, pollMs]);

  function retry() {
    setRecord({ read, result: { status: 'loading' } });
    setAttempt((value) => value + 1);
  }

  function replace(value: T) {
    setRecord({ read, result: { status: 'ready', value } });
    setAttempt((value) => value + 1);
  }

  return { result, retry, replace, current: record.read === read };
}
