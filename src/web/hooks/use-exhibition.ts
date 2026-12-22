import { useBattingNotice } from './use-batting-notice.ts';
import { useFieldPreparation } from './use-field-preparation.ts';
import { fieldNotice } from './field-notice.ts';
import type { ToastNotice } from '#components/ui/inline-toast';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  readExhibition,
  readSavedGame,
  resetExhibition,
  startExhibition,
  startScenario,
  type SavedGameRoute,
  type SavedGameUpdate,
} from '#api/exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { ExhibitionSelection } from '#models/exhibition-setup';
import type { GamePhase } from '#models/league/league';
import type { AdminGameModifiers } from '#models/game-modifiers';

type SavedGameUpdateLogo = Pick<SavedGameUpdate, 'logoId' | 'accent' | 'color'>;

export interface FieldAnimation {
  readonly sequence: number;
  readonly animateRunners: boolean;
}

export interface PitchIntervalSignal {
  readonly key: string;
  readonly durationMs: number;
}

export function useExhibition(game?: SavedGameRoute) {
  const { id, source, leagueId } = game ?? {};
  const [exhibition, setExhibition] = useState<ExhibitionSnapshot | null>(null);
  const [adminModifiers, setAdminModifiers] = useState<AdminGameModifiers>();
  const [phase, setPhase] = useState<GamePhase>();
  const [allStar, setAllStar] = useState(false);
  const [seasonNumber, setSeasonNumber] = useState<number>();
  const [leagueLogo, setLeagueLogo] = useState<SavedGameUpdateLogo>();
  const [gamePreview, setGamePreview] = useState<SavedGameUpdate['preview']>();
  const [fieldResumeInMs, setFieldResume] = useState<number>();
  const [pitchInterval, setPitchInterval] = useState<PitchIntervalSignal | null>(null);
  const [fieldNotices, setFieldNotices] = useState<ToastNotice[]>([]);
  const [animation, setAnimation] = useState<FieldAnimation | null>(null);
  const [fieldInactiveDelayMs, setFieldInactiveDelayMs] = useState(2_000);
  const [connectionError, setConnectionError] = useState(false);
  const [historyAvailable, setHistoryAvailable] = useState(true);
  const [missing, setMissing] = useState(false);
  const [scheduled, setScheduled] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState(false);
  const [resetError, setResetError] = useState(false);
  const finished =
    (exhibition?.status === 'final' && !exhibition.lifecycle) || exhibition?.status === 'failed';
  const cursor = useRef<number | undefined>(undefined);
  const reconnecting = useRef(false);
  const routeKey = `${source ?? ''}/${leagueId ?? ''}/${id ?? ''}`;
  const previousRoute = useRef(routeKey);

  useEffect(() => {
    if (previousRoute.current === routeKey) return;
    previousRoute.current = routeKey;
    cursor.current = undefined;
    setExhibition(null);
    setGamePreview(undefined);
    setScheduled(false);
    setMissing(false);
    setConnectionError(false);
  }, [routeKey]);

  const showFieldNotice = useCallback((notice: ToastNotice) => {
    setFieldNotices((current) =>
      current.some(({ kind, sequence }) => kind === notice.kind && sequence === notice.sequence)
        ? current
        : [...current, notice],
    );
  }, []);
  const expireFieldNotice = useCallback((notice: ToastNotice) => {
    setFieldNotices((current) =>
      current.filter(({ kind, sequence }) => kind !== notice.kind || sequence !== notice.sequence),
    );
  }, []);

  const applyUpdate = useCallback(
    ({
      snapshot,
      cursor: nextCursor,
      events,
      historyAvailable: retained,
      fieldInactiveDelayMs: delayMs,
      fieldResumeInMs: resumeInMs,
      phase,
      allStar,
      seasonNumber,
      logoId,
      accent,
      color,
      adminModifiers,
      preview,
    }: SavedGameUpdate) => {
      const previousCursor = cursor.current;
      const recovering = reconnecting.current;
      const interval = recovering
        ? null
        : pitchIntervalForUpdate(previousCursor, nextCursor, snapshot, resumeInMs);
      if (interval !== undefined) setPitchInterval(interval);
      setAnimation((previous) => {
        if (recovering) return null;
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
      if (previousCursor !== undefined && nextCursor < previousCursor) setFieldNotices([]);
      if (
        snapshot &&
        !reconnecting.current &&
        previousCursor !== undefined &&
        nextCursor > previousCursor
      ) {
        const notice = fieldNotice(events, snapshot);
        if (notice) showFieldNotice(notice);
      }
      cursor.current = nextCursor;
      reconnecting.current = false;
      setExhibition(snapshot);
      setAdminModifiers(adminModifiers);
      setFieldResume(resumeInMs);
      setFieldInactiveDelayMs(delayMs ?? 2_000);
      setPhase(phase);
      setAllStar(Boolean(allStar));
      setSeasonNumber(seasonNumber);
      setLeagueLogo({ logoId, accent, color });
      if (preview) setGamePreview(preview);
      setHistoryAvailable(retained ?? true);
      setScheduled(snapshot === null);
      setConnectionError(false);
    },
    [showFieldNotice],
  );

  useEffect(() => {
    if (starting || finished) return;

    const controller = new AbortController();
    let nextCheck: number | undefined;
    let inFlight = false;
    let done = false;
    let refreshOnVisible = false;
    let failures = 0;

    function readUpdate() {
      const after = reconnecting.current ? undefined : cursor.current;
      return id && source
        ? readSavedGame({ id, source, leagueId }, controller.signal, after)
        : readExhibition(controller.signal, after);
    }

    function scheduleRefresh() {
      if (controller.signal.aborted || document.hidden || done) return;
      if (refreshOnVisible) {
        refreshOnVisible = false;
        reconnecting.current = true;
        void refresh();
      } else {
        nextCheck = window.setTimeout(() => void refresh(), Math.min(500 * 2 ** failures, 15_000));
      }
    }

    async function refresh() {
      if (document.hidden || inFlight || done || controller.signal.aborted) return;
      inFlight = true;
      try {
        const update = await readUpdate();
        if (controller.signal.aborted) return;
        if (!update) {
          setConnectionError(false);
          setMissing(true);
          done = true;
          return;
        }
        applyUpdate(update);
        failures = 0;
        if (
          (update.snapshot?.status === 'final' && !update.snapshot.lifecycle) ||
          update.snapshot?.status === 'failed'
        ) {
          done = true;
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
        failures++;
        reconnecting.current = true;
        setAnimation(null);
        setConnectionError(true);
      } finally {
        inFlight = false;
        scheduleRefresh();
      }
    }

    function visibilityChanged() {
      window.clearTimeout(nextCheck);
      if (document.hidden) reconnecting.current = true;
      else if (inFlight) {
        // The pending response may predate the return to the visible tab.
        reconnecting.current = true;
        refreshOnVisible = true;
      } else void refresh();
    }
    document.addEventListener('visibilitychange', visibilityChanged);
    void refresh();

    return () => {
      controller.abort();
      window.clearTimeout(nextCheck);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [starting, finished, applyUpdate, id, source, leagueId]);

  async function start(selection?: ExhibitionSelection) {
    setStarting(true);
    setStartError(false);
    try {
      applyUpdate(
        await (id && source === 'scenario' ? startScenario(id) : startExhibition(selection)),
      );
    } catch {
      setStartError(true);
    } finally {
      setStarting(false);
    }
  }

  async function reset() {
    setStarting(true);
    setResetError(false);
    try {
      applyUpdate(await resetExhibition());
    } catch {
      setResetError(true);
    } finally {
      setStarting(false);
    }
  }

  const fieldReady = useFieldPreparation(exhibition, fieldResumeInMs);
  useBattingNotice(exhibition, fieldReady, showFieldNotice, !connectionError);
  return {
    fieldReady,
    exhibition,
    adminModifiers,
    phase,
    allStar,
    seasonNumber,
    leagueLogo,
    gamePreview,
    pitchInterval,
    animation,
    fieldInactiveDelayMs,
    fieldNotices,
    expireFieldNotice,
    connectionError,
    starting,
    startError,
    start,
    resetError,
    reset,
    missing,
    scheduled,
    historyAvailable,
  };
}

function pitchIntervalForUpdate(
  previousCursor: number | undefined,
  nextCursor: number,
  snapshot: ExhibitionSnapshot | null,
  resumeInMs: number | undefined,
): PitchIntervalSignal | null | undefined {
  if (previousCursor !== undefined && nextCursor < previousCursor) return null;
  if (!snapshot || snapshot.status !== 'playing' || !snapshot.latest) return null;
  const isNewPitch = previousCursor === undefined ? nextCursor > 0 : nextCursor > previousCursor;
  if (!isNewPitch) return undefined;
  if (resumeInMs === undefined || !Number.isFinite(resumeInMs) || resumeInMs <= 0) return null;
  return {
    key: `${snapshot.seed}/${snapshot.latest.sequence}`,
    durationMs: resumeInMs,
  };
}
