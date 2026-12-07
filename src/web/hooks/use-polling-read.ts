import { useEffect, useState } from 'react';

type ReadState<T> = { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: T | null };

export function usePollingRead<T>(read: (signal: AbortSignal) => Promise<T | null>, pollMs: number) {
  const [result, setResult] = useState<ReadState<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    function refresh() {
      void read(controller.signal).then(
        (value) => { if (!controller.signal.aborted) setResult({ status: 'ready', value }); },
        () => { if (!controller.signal.aborted) setResult((previous) => previous.status === 'ready' ? previous : { status: 'error' }); },
      ).finally(() => {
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
    setResult({ status: 'loading' });
    setAttempt((value) => value + 1);
  }

  function replace(value: T) {
    setResult({ status: 'ready', value });
    setAttempt((value) => value + 1);
  }

  return { result, retry, replace };
}
