import { startStatsBackfill } from '#server/statistics/backfill';
import { startOffseasonRunner } from '#server/offseason/windows/runner';
import { applyOffseasonWrite } from '#server/offseason/market/repository';
import type { OffseasonWrite } from '#server/offseason/market/models';
import {
  applyPublicationWrite,
  type PublicationWrite,
} from '#server/management/publication/requests';
import {
  creditCompletedContracts,
  pendingContractSeasons,
} from '#server/offseason/finance/ordinals';
import { createWriteQueue, type WriteStatement } from '#server/storage/write-queue';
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
import { resetCurrentSeasonsAndReplay } from '#server/management/world/world-maintenance';
import { runDefaultFarmProvisioningBatch } from '#server/farms/provisioning/default-farms';
import { startFarmDailyRunner } from '#server/farms/daily/runner';
import { applyFarmDailyWrite, type FarmDailyWrite } from '#server/farms/daily/repository';
import { cleanupTemporaryData } from '#server/storage/temporary-cleanup';
import { applyClosureWrite, type ClosureWrite } from '#server/management/closures';

export function createHostPlayback(
  database: DatabaseSync,
  directory: string | undefined,
  pacing: LeaguePacing | undefined,
  exhibitionPitchMs: number,
  onError: (error: unknown) => void,
  initialPaused = false,
  maintenanceMode = false,
  onInfo: (fields: Record<string, unknown>, message: string) => void = () => {},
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
  let checkpointRecovery: Promise<void> | undefined;
  const writer = directory ? createWriteQueue(resolve(directory, 'world.sqlite')) : undefined;
  const initialize: ScrubWrite = { kind: 'initialize', now: now(), timeZone: hostTimeZone() };
  const farmTimeZone = hostTimeZone();
  const initializeFarm: FarmDailyWrite = { kind: 'initialize', now: now(), timeZone: farmTimeZone };
  const completedSeasons = pendingContractSeasons(database);
  const scrubReady = writer
    ? writer.write([
        { scrub: initialize },
        { farmDaily: initializeFarm },
        { offseason: { kind: 'world-pause', paused: initialPaused, now: now() } },
        ...completedSeasons.map((contractSeasonId) => ({ contractSeasonId, now: now() })),
      ])
    : Promise.resolve(
        inTransaction(database, () => {
          applyScrubWrite(database, initialize);
          applyFarmDailyWrite(database, initializeFarm);
          applyOffseasonWrite(database, { kind: 'world-pause', paused: initialPaused, now: now() });
          for (const id of completedSeasons) creditCompletedContracts(database, id);
        }),
      );
  let scrub: ReturnType<typeof startScrubRunner> | undefined;
  let farm: ReturnType<typeof startFarmDailyRunner> | undefined;
  let market: ReturnType<typeof startOffseasonRunner> | undefined;
  if (maintenanceMode)
    onInfo(
      { option: 'maintenanceMode', enabled: true },
      'Maintenance mode enabled; simulation runners are paused.',
    );
  let stats = startStatsBackfill(database, writer, onError, onInfo);
  let runner = start();
  function startScrub() {
    if (writer && !maintenanceMode && !closed && !busy && !market)
      market = startOffseasonRunner(database, writer, now, onError, onInfo);
    if (writer && !maintenanceMode && !paused && !closed && !busy && !scrub) {
      onInfo({ job: 'scrub-simulation', event: 'started' }, 'Scrub simulation started.');
      scrub = startScrubRunner(
        database,
        writer,
        {
          now,
          pitchMs: () => readScrubSettings(database).pitchMs ?? settings.exhibitionPitchMs,
          wait: pacing?.wait,
        },
        onError,
        onInfo,
      );
    }
  }
  function startFarm() {
    if (!writer || maintenanceMode || paused || closed || busy || farm) return;
    const timeZone = hostTimeZone();
    farm = startFarmDailyRunner(
      database,
      writer,
      { now, wait: pacing?.wait },
      timeZone,
      onError,
      onInfo,
    );
  }
  void scrubReady
    .then(() => {
      startScrub();
      startFarm();
    })
    .catch(onError);

  function start() {
    if (!directory || !pacing || maintenanceMode || paused || closed) return undefined;
    return startSlateRunner(
      database,
      resolve(directory, 'world.sqlite'),
      {
        ...pacing,
        bootTime: now(),
        pitchMs: settings.leaguePitchMs,
        slatePauseMs: settings.roundPauseMs,
        restStart: settings.restStart,
        restEnd: settings.restEnd,
        leaguePacing: (id) => effectiveLeaguePlayback(database, id, settings),
      },
      onError,
      writer,
      onInfo,
      (error) => {
        if (checkpointRecovery || !directory) return;
        onInfo(
          { event: 'checkpoint-recovery', gameId: error.gameId },
          'Checkpoint recovery scheduled.',
        );
        checkpointRecovery = exclusive(() =>
          resetCurrentSeasonsAndReplay(database, resolve(directory, 'world.sqlite'), now(), {
            slatePauseMs: settings.roundPauseMs,
            leaguePacing: (id) => effectiveLeaguePlayback(database, id, settings),
          }),
        )
          .then(() => undefined)
          .catch((recoveryError: unknown) => {
            onError(recoveryError);
          })
          .finally(() => {
            checkpointRecovery = undefined;
          });
      },
    );
  }

  async function stop() {
    if (stopping) return stopping;
    const current = runner;
    runner = undefined;
    const currentScrub = scrub;
    scrub = undefined;
    const currentMarket = market;
    market = undefined;
    const currentFarm = farm;
    farm = undefined;
    stopping = Promise.all([
      current?.close(),
      currentScrub?.close(),
      currentMarket?.close(),
      currentFarm?.close(),
    ]).then(() => {});
    try {
      await stopping;
    } finally {
      stopping = undefined;
    }
  }

  async function exclusive<T>(work: () => T | Promise<T>, allowPaused = false): Promise<T> {
    if (busy) conflict('World maintenance is already in progress.');
    if ((!allowPaused && paused) || closed)
      conflict('Resume the world before running maintenance.');
    busy = true;
    try {
      await stats.close();
      await stop();
      return await work();
    } finally {
      settings = readPlaybackSettings(database, defaults);
      stats = startStatsBackfill(database, writer, onError, onInfo);
      runner = start();
      busy = false;
      startScrub();
      startFarm();
    }
  }

  async function pauseWorld() {
    if (busy) conflict('World maintenance is already in progress.');
    if (closed) conflict('This world runtime is closed.');
    paused = true;
    busy = true;
    try {
      await stop();
      await writeOffseason({ kind: 'world-pause', paused: true, now: now() });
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
    await writeOffseason({ kind: 'world-pause', paused: false, now: now() });
    settings = readPlaybackSettings(database, defaults);
    paused = false;
    try {
      runner = start();
      startScrub();
      startFarm();
    } catch (error) {
      paused = true;
      throw error;
    }
  }

  async function writeOffseason(command: OffseasonWrite) {
    await scrubReady;
    if (command.kind === 'control' && command.action === 'advance' && maintenanceMode)
      conflict('Simulation is paused in maintenance mode.');
    if (command.kind === 'control' && command.action === 'advance' && paused)
      conflict('Resume the world before advancing the offseason.');
    if (writer) await writer.write([{ offseason: command }]);
    else inTransaction(database, () => applyOffseasonWrite(database, command));
  }

  async function writeManagerPlan(statement: WriteStatement) {
    await scrubReady;
    if (writer) await writer.write([statement]);
    else
      inTransaction(database, () => {
        const { changes } = database.prepare(statement.sql).run(...statement.values);
        if (statement.expectChanges !== undefined && changes !== statement.expectChanges)
          throw new Error('The manager plan changed before it could be saved.');
      });
  }

  return {
    directory,
    scrubReady,
    scrubFailed: () => scrub?.failed() ?? false,
    writeOffseason,
    writeManagerPlan,
    now,
    writeClosure: async (command: ClosureWrite) => {
      await scrubReady;
      if (writer) await writer.write([{ closure: command }]);
      else inTransaction(database, () => applyClosureWrite(database, command));
    },
    writePublication: async (command: PublicationWrite) => {
      await scrubReady;
      if (writer) await writer.write([{ publication: command }]);
      else inTransaction(database, () => applyPublicationWrite(database, command));
    },
    offseasonFailed: () => market?.failed() ?? false,
    writeScrub: async (write: ScrubWrite) => {
      await scrubReady;
      if (writer) await writer.write([{ scrub: write }]);
      else inTransaction(database, () => applyScrubWrite(database, write));
    },
    writeFarmProvisioning: async () => {
      await scrubReady;
      if (writer) await writer.write([{ farmProvisioning: { now: now() } }]);
      else inTransaction(database, () => runDefaultFarmProvisioningBatch(database, now()));
    },
    cleanupTemporaryEvents: async (at: number, announceOnline = false): Promise<void> => {
      await scrubReady;
      if (writer) await writer.write([{ temporaryCleanup: { now: at, announceOnline } }]);
      else inTransaction(database, () => cleanupTemporaryData(database, at, announceOnline));
    },
    writeFarmDaily: async (command: FarmDailyWrite) => {
      await scrubReady;
      if (writer) await writer.write([{ farmDaily: command }]);
      else inTransaction(database, () => applyFarmDailyWrite(database, command));
    },
    farmDailyFailed: () => farm?.failed() ?? false,
    settings: (): PlaybackSettings => settings,
    busy: () => busy,
    paused: () => paused,
    simulationsPaused: () => paused || maintenanceMode,
    pauseWorld,
    resumeWorld,
    exclusive,
    pause: (seasonId: string) => runner?.pause(seasonId),
    failed: (id: string) => runner?.failed(id) ?? false,
    close: async () => {
      closed = true;
      await scrubReady.catch(() => {});
      await stop();
      await checkpointRecovery;
      await stats.close();
      await writer?.close();
    },
  };
}

export type HostPlayback = ReturnType<typeof createHostPlayback>;
