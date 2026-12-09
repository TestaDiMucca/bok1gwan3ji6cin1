import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { PlaybackSettings } from '#models/admin';
import { conflict } from '#server/management/errors';
import {
  effectiveLeaguePlayback,
  readPlaybackSettings,
} from '#server/management/playback-settings';
import { startSlateRunner, type LeaguePacing } from './slate-runner.ts';

export function createHostPlayback(
  database: DatabaseSync,
  directory: string | undefined,
  pacing: LeaguePacing | undefined,
  exhibitionPitchMs: number,
  onError: (error: unknown) => void,
) {
  const defaults = {
    leaguePitchMs: pacing?.pitchMs ?? 2000,
    roundPauseMs: pacing?.slatePauseMs ?? 30_000,
    exhibitionPitchMs,
  };
  const bootTime = pacing?.now?.() ?? Date.now();
  let settings = readPlaybackSettings(database, defaults);
  let busy = false;
  let runner = start();

  function start() {
    if (!directory || !pacing) return undefined;
    return startSlateRunner(
      database,
      resolve(directory, 'world.sqlite'),
      {
        ...pacing,
        bootTime,
        pitchMs: settings.leaguePitchMs,
        slatePauseMs: settings.roundPauseMs,
        leaguePacing: (id) => effectiveLeaguePlayback(database, id, settings),
      },
      onError,
    );
  }

  async function exclusive<T>(work: () => T | Promise<T>): Promise<T> {
    if (busy) conflict('World maintenance is already in progress.');
    busy = true;
    try {
      await runner?.close();
      return await work();
    } finally {
      settings = readPlaybackSettings(database, defaults);
      runner = start();
      busy = false;
    }
  }

  return {
    directory,
    settings: (): PlaybackSettings => settings,
    busy: () => busy,
    exclusive,
    pause: (seasonId: string) => runner?.pause(seasonId),
    failed: (id: string) => runner?.failed(id) ?? false,
    close: () => runner?.close(),
  };
}

export type HostPlayback = ReturnType<typeof createHostPlayback>;
