import { createWriteQueue } from '#server/storage/write-queue';
import { startScrubRunner } from '#server/scrub/runtime/runner';
import {
  applyScrubWrite,
  readScrubSettings,
  type ScrubWrite,
} from '#server/scrub/runtime/repository';
import { inTransaction } from '#server/storage/database';
import { hostTimeZone } from '#server/worlds/host-time-zone';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { PlaybackSettings } from '#models/admin';
import { conflict } from '#server/management/errors';
import {
  effectiveLeaguePlayback,
  readPlaybackSettings,
} from '#server/management/playback-settings';
import { startSlateRunner, type LeaguePacing } from './slate-runner.ts';
import { recordPlaybackPause, resumePlaybackTiming } from './world-pause-timing.ts';

export function createHostPlayback(
  database: DatabaseSync,
  directory: string | undefined,
  pacing: LeaguePacing | undefined,
  exhibitionPitchMs: number,
  onError: (error: unknown) => void,
  initialPaused = false,
) {
  const defaults = {
    leaguePitchMs: pacing?.pitchMs ?? 2000,
    roundPauseMs: pacing?.slatePauseMs ?? 30_000,
    exhibitionPitchMs,
    warmupMs: 10000,
    wrapupMs: 2000,
  };
  const now = pacing?.now ?? Date.now;
  let settings = readPlaybackSettings(database, defaults);
  let busy = false;
  let paused = initialPaused;
  let closed = false;
  let stopping: Promise<void> | undefined;
  const writer = directory ? createWriteQueue(resolve(directory, 'world.sqlite')) : undefined;
  const initialize: ScrubWrite = { kind: 'initialize', now: now(), timeZone: hostTimeZone() };
  const scrubReady = writer
    ? writer.write([{ scrub: initialize }])
    : Promise.resolve(inTransaction(database, () => applyScrubWrite(database, initialize)));
  let scrub: ReturnType<typeof startScrubRunner> | undefined;
  let runner = start();
  function startScrub() {
    if (writer && !paused && !closed && !busy && !scrub)
      scrub = startScrubRunner(
        database,
        writer,
        {
          now,
          pitchMs: () => readScrubSettings(database).pitchMs ?? settings.exhibitionPitchMs,
          wait: pacing?.wait,
        },
        onError,
      );
  }
  void scrubReady.then(startScrub).catch(onError);

  function start() {
    if (!directory || !pacing || paused || closed) return undefined;
    return startSlateRunner(
      database,
      resolve(directory, 'world.sqlite'),
      {
        ...pacing,
        bootTime: now(),
        pitchMs: settings.leaguePitchMs,
        slatePauseMs: settings.roundPauseMs,
        leaguePacing: (id) => effectiveLeaguePlayback(database, id, settings),
      },
      onError,
      writer,
    );
  }

  async function stop() {
    if (stopping) return stopping;
    const current = runner;
    runner = undefined;
    const currentScrub = scrub;
    scrub = undefined;
    stopping = Promise.all([current?.close(), currentScrub?.close()]).then(() => {});
    try {
      await stopping;
    } finally {
      stopping = undefined;
    }
  }

  async function exclusive<T>(work: () => T | Promise<T>): Promise<T> {
    if (busy) conflict('World maintenance is already in progress.');
    if (paused || closed) conflict('Resume the world before running maintenance.');
    busy = true;
    try {
      await stop();
      return await work();
    } finally {
      settings = readPlaybackSettings(database, defaults);
      runner = start();
      busy = false;
      startScrub();
    }
  }

  async function pauseWorld() {
    if (busy) conflict('World maintenance is already in progress.');
    if (closed) conflict('This world runtime is closed.');
    paused = true;
    busy = true;
    try {
      await stop();
      return recordPlaybackPause(database, now());
    } finally {
      busy = false;
    }
  }

  async function resumeWorld(pausedAt: number) {
    if (busy || closed) conflict('This world runtime cannot resume right now.');
    if (!paused) return;
    await scrubReady;
    resumePlaybackTiming(database, pausedAt, now());
    settings = readPlaybackSettings(database, defaults);
    paused = false;
    try {
      runner = start();
      startScrub();
    } catch (error) {
      paused = true;
      throw error;
    }
  }

  return {
    directory,
    scrubReady,
    scrubFailed: () => scrub?.failed() ?? false,
    writeScrub: async (write: ScrubWrite) => {
      await scrubReady;
      if (writer) await writer.write([{ scrub: write }]);
      else inTransaction(database, () => applyScrubWrite(database, write));
    },
    settings: (): PlaybackSettings => settings,
    busy: () => busy,
    paused: () => paused,
    pauseWorld,
    resumeWorld,
    exclusive,
    pause: (seasonId: string) => runner?.pause(seasonId),
    failed: (id: string) => runner?.failed(id) ?? false,
    close: async () => {
      closed = true;
      await scrubReady.catch(() => {});
      await stop();
      await writer?.close();
    },
  };
}

export type HostPlayback = ReturnType<typeof createHostPlayback>;
