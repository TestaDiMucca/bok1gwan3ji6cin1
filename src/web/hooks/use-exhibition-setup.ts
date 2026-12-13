import { useEffect, useState } from 'react';
import { readExhibitionSetup } from '#api/exhibition';
import type { ExhibitionSetup } from '#models/exhibition-setup';

type SetupState =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: ExhibitionSetup };

export function useExhibitionSetup(enabled: boolean) {
  const [state, setState] = useState<SetupState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void readExhibitionSetup(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setState({ status: 'ready', value });
      },
      () => {
        if (!controller.signal.aborted) setState({ status: 'error' });
      },
    );
    return () => controller.abort();
  }, [enabled, attempt]);
  return {
    state,
    retry: () => {
      setState({ status: 'loading' });
      setAttempt((value) => value + 1);
    },
  };
}
