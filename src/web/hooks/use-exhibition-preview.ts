import { useEffect, useState } from 'react';
import { previewExhibition } from '#api/exhibition';
import type { ExhibitionPreview, ExhibitionSelection } from '#models/exhibition-setup';

type PreviewState =
  { key: string; status: 'error' } | { key: string; status: 'ready'; value: ExhibitionPreview };

export function useExhibitionPreview(selection?: ExhibitionSelection) {
  const away = selection?.away;
  const home = selection?.home;
  const designatedHitter = selection?.designatedHitter;
  const key = JSON.stringify([away, home, designatedHitter]);
  const [state, setState] = useState<PreviewState>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!away || !home || designatedHitter === undefined) return;
    const controller = new AbortController();
    void previewExhibition(
      { away, home, designatedHitter, regulationInnings: 9, modifier: 'none' },
      controller.signal,
    ).then(
      (value) => {
        if (!controller.signal.aborted) setState({ key, status: 'ready', value });
      },
      () => {
        if (!controller.signal.aborted) setState({ key, status: 'error' });
      },
    );
    return () => controller.abort();
  }, [away, home, designatedHitter, key, attempt]);
  return {
    state: state?.key === key ? state : { status: 'loading' as const },
    retry: () => setAttempt((value) => value + 1),
  };
}
