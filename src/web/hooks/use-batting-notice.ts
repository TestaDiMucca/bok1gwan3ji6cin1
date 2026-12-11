import { useEffect, useRef } from 'react';
import type { ToastNotice } from '#components/ui/inline-toast';
import { exhibitionCopy as copy } from '#copy/en/exhibition';
import { gamePlayers } from '#helpers/game-players';
import type { ExhibitionSnapshot } from '#models/exhibition';

export function useBattingNotice(
  snapshot: ExhibitionSnapshot | null,
  ready: boolean,
  show: (notice: ToastNotice) => void,
  connected: boolean,
) {
  const previous = useRef('');
  const live = snapshot?.status === 'playing' && !snapshot.lifecycle ? snapshot : undefined;
  const key = live
    ? `${live.seed}/${live.position.inning}/${live.position.batting}/${live.position.batterId}`
    : '';
  useEffect(() => {
    if (!live || !connected || !ready || previous.current === key) return;
    previous.current = key;
    const batter = gamePlayers(live[live.position.batting]).find(
      ({ id }) => id === live.position.batterId,
    );
    if (batter)
      show({
        kind: 'batter',
        sequence: (live.latest?.sequence ?? 0) + 0.5,
        message: copy.nowBatting(batter.name),
      });
  }, [key, live, ready, show, connected]);
}
