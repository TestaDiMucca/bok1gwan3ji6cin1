import { useCallback, useEffect, useRef, useState } from 'react';
import { readExhibition, startExhibition } from '#api/exhibition';
import type { ExhibitionSnapshot, ExhibitionUpdate } from '#models/exhibition';
import type { GamePitchEvent } from '#models/game-result';

export function useExhibition() {
  const [exhibition, setExhibition] = useState<ExhibitionSnapshot | null>(null);
  const [animation, setAnimation] = useState<GamePitchEvent | null>(null);
  const [connectionError, setConnectionError] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState(false);
  const finished = exhibition?.status === 'final' || exhibition?.status === 'failed';
  const cursor = useRef<number | undefined>(undefined);

  const applyUpdate = useCallback(({ snapshot, cursor: nextCursor, events }: ExhibitionUpdate) => {
    if (snapshot.status === 'waiting') setAnimation(null);
    const newest = events.at(-1);
    if (newest) setAnimation(newest);
    cursor.current = nextCursor;
    setExhibition(snapshot);
    setConnectionError(false);
  }, []);

  useEffect(() => {
    if (starting || finished) return;

    const controller = new AbortController();
    let nextCheck: number | undefined;

    async function refresh() {
      try {
        const update = await readExhibition(controller.signal, cursor.current);
        if (controller.signal.aborted) return;
        applyUpdate(update);
        if (update.snapshot.status === 'final' || update.snapshot.status === 'failed') return;
      } catch {
        if (controller.signal.aborted) return;
        setConnectionError(true);
      }
      nextCheck = window.setTimeout(() => void refresh(), 500);
    }

    void refresh();

    return () => {
      controller.abort();
      window.clearTimeout(nextCheck);
    };
  }, [starting, finished, applyUpdate]);

  async function start() {
    setStarting(true);
    setStartError(false);
    try {
      applyUpdate(await startExhibition());
    } catch {
      setStartError(true);
    } finally {
      setStarting(false);
    }
  }

  return { exhibition, animation, connectionError, starting, startError, start };
}
