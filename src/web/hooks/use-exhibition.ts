import { useBattingNotice } from './use-batting-notice.ts';
import { useFieldPreparation } from './use-field-preparation.ts';
import { fieldNotice } from './field-notice.ts';
import type { ToastNotice } from '#components/ui/inline-toast';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  readExhibition,
  readSavedGame,
  startExhibition,
  startScenario,
  type SavedGameRoute,
  type SavedGameUpdate,
} from '#api/exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { GamePhase } from '#models/league/league';

export interface FieldAnimation {
  readonly sequence: number;
  readonly animateRunners: boolean;
}

export function useExhibition(game?: SavedGameRoute) {
  const { id, source, leagueId } = game ?? {};
  const [exhibition, setExhibition] = useState<ExhibitionSnapshot | null>(null);
  const [phase, setPhase] = useState<GamePhase>();
  const [seasonNumber, setSeasonNumber] = useState<number>();
  const [fieldResumeInMs, setFieldResume] = useState<number>();
  const [fieldPlay, setFieldPlay] = useState<ToastNotice | null>(null);
  const [animation, setAnimation] = useState<FieldAnimation | null>(null);
  const [fieldInactiveDelayMs, setFieldInactiveDelayMs] = useState(2_000);
  const [connectionError, setConnectionError] = useState(false);
  const [historyAvailable, setHistoryAvailable] = useState(true);
  const [missing, setMissing] = useState(false);
  const [scheduled, setScheduled] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState(false);
  const finished =
    (exhibition?.status === 'final' && !exhibition.lifecycle) || exhibition?.status === 'failed';
  const cursor = useRef<number | undefined>(undefined);
  const reconnecting = useRef(false);

  const applyUpdate = useCallback(
    ({
      snapshot,
      cursor: nextCursor,
      events,
      historyAvailable: retained,
      fieldInactiveDelayMs: delayMs,
      fieldResumeInMs: resumeInMs,
      phase,
      seasonNumber,
    }: SavedGameUpdate) => {
      const previousCursor = cursor.current;
      setAnimation((previous) => {
        if (snapshot?.status !== 'playing' && snapshot?.status !== 'final') return null;
        const sequence = snapshot.latest?.sequence;
        if (nextCursor === previousCursor) return previous?.sequence === sequence ? previous : null;
        const newest = events.at(-1);
        if (
          !newest ||
          newest.sequence !== sequence ||
          (previousCursor !== undefined && nextCursor < previousCursor)
        )
          return null;
        // A catch-up pitch can still show the ball path, while runners use the current snapshot.
        const animateRunners =
          events.length === 1 &&
          (previousCursor === undefined || nextCursor === previousCursor + 1);
        return { sequence, animateRunners };
      });
      if (previousCursor !== undefined && nextCursor < previousCursor) setFieldPlay(null);
      if (
        snapshot &&
        !reconnecting.current &&
        previousCursor !== undefined &&
        nextCursor > previousCursor
      ) {
        const notice = fieldNotice(events, snapshot);
        if (notice) setFieldPlay(notice);
      }
      cursor.current = nextCursor;
      reconnecting.current = false;
      setExhibition(snapshot);
      setFieldResume(resumeInMs);
      setFieldInactiveDelayMs(delayMs ?? 2_000);
      setPhase(phase);
      setSeasonNumber(seasonNumber);
      setHistoryAvailable(retained ?? true);
      setScheduled(snapshot === null);
      setConnectionError(false);
    },
    [],
  );

  useEffect(() => {
    if (starting || finished) return;

    const controller = new AbortController();
    let nextCheck: number | undefined;

    async function refresh() {
      try {
        const update =
          id && source
            ? await readSavedGame({ id, source, leagueId }, controller.signal, cursor.current)
            : await readExhibition(controller.signal, cursor.current);
        if (controller.signal.aborted) return;
        if (!update) {
          setConnectionError(false);
          setMissing(true);
          return;
        }
        applyUpdate(update);
        if (
          (update.snapshot?.status === 'final' && !update.snapshot.lifecycle) ||
          update.snapshot?.status === 'failed'
        )
          return;
      } catch {
        if (controller.signal.aborted) return;
        reconnecting.current = true;
        setAnimation(null);
        setConnectionError(true);
      }
      nextCheck = window.setTimeout(() => void refresh(), 500);
    }

    void refresh();

    return () => {
      controller.abort();
      window.clearTimeout(nextCheck);
    };
  }, [starting, finished, applyUpdate, id, source, leagueId]);

  async function start() {
    setStarting(true);
    setStartError(false);
    try {
      applyUpdate(await (id && source === 'scenario' ? startScenario(id) : startExhibition()));
    } catch {
      setStartError(true);
    } finally {
      setStarting(false);
    }
  }

  const fieldReady = useFieldPreparation(exhibition, fieldResumeInMs);
  useBattingNotice(exhibition, fieldReady, setFieldPlay, !connectionError);
  return {
    fieldReady,
    exhibition,
    phase,
    seasonNumber,
    animation,
    fieldInactiveDelayMs,
    fieldPlay,
    connectionError,
    starting,
    startError,
    start,
    missing,
    scheduled,
    historyAvailable,
  };
}
