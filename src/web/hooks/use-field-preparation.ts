import { useEffect, useState } from 'react';
import type { ExhibitionSnapshot } from '#models/exhibition';

/** Follow server pacing; polling refreshes the remaining time without extending a hold. */
export function useFieldPreparation(snapshot: ExhibitionSnapshot | null, resumeInMs?: number) {
  const key =
    snapshot && (snapshot.status === 'playing' || snapshot.status === 'final')
      ? `${snapshot.seed}/${snapshot.latest?.sequence ?? 0}/${snapshot.lifecycle ?? ''}`
      : '';
  const [readyKey, setReady] = useState('');
  const canResume = snapshot?.status === 'playing' && snapshot.lifecycle !== 'wrapping';
  useEffect(() => {
    if (!canResume || resumeInMs === undefined) return;
    const timer = window.setTimeout(() => setReady(key), Math.max(0, resumeInMs - 1000));
    return () => window.clearTimeout(timer);
  }, [key, canResume, resumeInMs]);
  return canResume && readyKey === key;
}
