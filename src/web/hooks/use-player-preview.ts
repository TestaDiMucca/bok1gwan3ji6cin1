import { useEffect, useState } from 'react';
import { readPlayerCard } from '#api/players';
import type { PlayerCardData } from '#models/player-directory';

export function usePlayerPreview(id: string, open: boolean) {
  const [loaded, setLoaded] = useState<PlayerCardData | null>(null);
  useEffect(() => {
    if (!open || loaded?.id === id) return;
    const controller = new AbortController();
    void readPlayerCard(id, controller.signal).then(
      (player) => {
        if (!controller.signal.aborted) setLoaded(player);
      },
      () => {
        /* The frozen game card remains available if the world profile is missing. */
      },
    );
    return () => controller.abort();
  }, [id, open, loaded]);
  return loaded?.id === id ? loaded : null;
}
