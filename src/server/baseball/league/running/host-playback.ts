import { recordPlaybackPause, resumePlaybackTiming } from './world-pause-timing.ts';
import { compactMarketHistory } from '#server/baseball/offseason/market/retention';
import { startCityEconomyRunner } from '#server/world/city-economy/runner';
import { startStatsBackfill } from '#server/baseball/statistics/backfill';
import { startRosterProcessingRunner } from '#server/baseball/offseason/windows/runner';
import { applyOffseasonWrite } from '#server/baseball/offseason/market/repository';
import type { OffseasonWrite } from '#server/baseball/offseason/market/models';
import {
  applyPublicationWrite,
  type PublicationWrite,
} from '#server/application/management/publication/requests';
import {
  creditCompletedContracts,
  pendingContractSeasons,
} from '#server/baseball/offseason/finance/ordinals';
import { createWriteQueue, type WriteStatement } from '#server/infrastructure/storage/write-queue';
import { startScrubRunner } from '#server/baseball/simulation/scrub/runtime/runner';
import {
  applyScrubWrite,
  readScrubSettings,
  type ScrubWrite,
} from '#server/baseball/simulation/scrub/runtime/repository';
import { inTransaction } from '#server/infrastructure/storage/database';
import { applyCivicExchange, type CivicExchange } from '#server/world/civic/templates';
import { createWorldReads } from '#server/infrastructure/workers/world-reads';
import { refreshRailNetwork } from '#server/world/rail/repository';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { PlaybackSettings } from '#models/admin';
import { conflict } from '#server/application/management/errors';
import {
  effectiveLeaguePlayback,
  readPlaybackSettings,
} from '#server/application/management/playback-settings';
import { startSlateRunner, type LeaguePacing } from './slate-runner.ts';

import { runAdminTask } from '#server/infrastructure/workers/admin-runner';
import { runDefaultFarmProvisioningBatch } from '#server/baseball/farms/provisioning/default-farms';
import { startFarmDailyRunner } from '#server/baseball/farms/daily/runner';
import { applyFarmDailyWrite, type FarmDailyWrite } from '#server/baseball/farms/daily/repository';
import { cleanupTemporaryData } from '#server/infrastructure/storage/temporary-cleanup';
import { applyClosureWrite, type ClosureWrite } from '#server/application/management/closures';
import { startAllStarRunner } from '#server/baseball/all-star/runner';
import {
  applyWorldCrud,
  type WorldCrud,
  type WorldCrudResult,
} from '#server/application/management/world/crud';
import {
  applyEntityCrud,
  type EntityCrud,
  type EntityCrudResult,
} from '#server/application/management/world/entity-crud';

export function createHostPlayback(
  database: DatabaseSync,
  directory: string | undefined,
  pacing: LeaguePacing | undefined,
  exhibitionPitchMs: number,
  onError: (error: unknown) => void,
  initialPaused = false,
  maintenanceMode = false,
  onInfo: (fields: Record<string, unknown>, message: string) => void = () => {},
  syncCivicTemplates?: () => Promise<void>,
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
  const worldReads = createWorldReads(database, directory);
  let railRefresh: Promise<void> | undefined;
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
  let economy: ReturnType<typeof startCityEconomyRunner> | undefined;
  let scrub: ReturnType<typeof startScrubRunner> | undefined;
  let allStars: ReturnType<typeof startAllStarRunner> | undefined;
  let farm: ReturnType<typeof startFarmDailyRunner> | undefined;
  let market: ReturnType<typeof startRosterProcessingRunner> | undefined;
  if (maintenanceMode)
    onInfo(
      { option: 'maintenanceMode', enabled: true },
      'Maintenance mode enabled; simulation runners are paused.',
    );
  let stats = startStatsBackfill(database, writer, onError, onInfo);
  let runner = start();
  function startScrub() {
    startWorldServices();
    if (writer && !maintenanceMode && !closed && !busy && !market)
      market = startRosterProcessingRunner(database, writer, now, onError, onInfo);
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
  function startWorldServices() {
    if (writer && !maintenanceMode && !paused && !closed && !busy && !economy)
      economy = startCityEconomyRunner(database, writer, now, onError, syncCivicTemplates);
    if (writer && !maintenanceMode && !paused && !closed && !busy && !allStars)
      allStars = startAllStarRunner(
        database,
        writer,
        (id) => effectiveLeaguePlayback(database, id, settings).leaguePitchMs,
        onError,
        pacing?.wait,
      );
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
          runAdminTask({ kind: 'reset', directory, settings, now: now() }),
        )
          .then(() => undefined)
          .catch((recoveryError: unknown) => {
            onError(recoveryError);
          })
          .finally(() => {
            checkpointRecovery = undefined;
          });
      },
      async (season, cutoff, signal) => {
        await runAdminTask(
          {
            kind: 'catch-up',
            directory,
            settings,
            leagueId: season.leagueId,
            seasonId: season.id,
            cutoff,
            simulationNow: now(),
          },
          undefined,
          signal,
          writer,
        );
      },
    );
  }

  async function stop() {
    if (stopping) return stopping;
    const currentEconomy = economy;
    economy = undefined;
    const current = runner;
    runner = undefined;
    const currentScrub = scrub;
    scrub = undefined;
    const currentAllStars = allStars;
    allStars = undefined;
    const currentMarket = market;
    market = undefined;
    const currentFarm = farm;
    farm = undefined;
    stopping = Promise.all([
      current?.close(),
      currentEconomy?.close(),
      currentScrub?.close(),
      currentAllStars?.close(),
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
      runner ??= start();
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
      const at = now();
      if (writer)
        return Number(await writer.writeResult([{ playbackTiming: { kind: 'pause', at } }]));
      return inTransaction(database, () => recordPlaybackPause(database, at));
    } finally {
      busy = false;
    }
  }

  async function resumeWorld(pausedAt: number) {
    if (busy || closed) conflict('This world runtime cannot resume right now.');
    if (!paused) return;
    await scrubReady;
    const resumedAt = now();
    if (writer)
      await writer.write([{ playbackTiming: { kind: 'resume', at: pausedAt, now: resumedAt } }]);
    else inTransaction(database, () => resumePlaybackTiming(database, pausedAt, resumedAt));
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
    readWorldView: worldReads.load,
    renderArtwork: worldReads.artwork,
    preview: worldReads.preview,
    async ensureRail() {
      if (database.prepare('SELECT 1 FROM world_rail WHERE singleton=1').get()) return;
      if (!railRefresh) {
        railRefresh = (async () => {
          if (writer) await writer.write([{ refreshRail: true }]);
          else inTransaction(database, () => refreshRailNetwork(database));
        })().finally(() => {
          railRefresh = undefined;
        });
      }
      await railRefresh;
    },
    scrubReady,
    scrubFailed: () => scrub?.failed() ?? false,
    writeOffseason,
    writeManagerPlan,
    async writeCivicExchange(exchange: CivicExchange) {
      if (writer) await writer.write([{ civicExchange: exchange }]);
      else inTransaction(database, () => applyCivicExchange(database, exchange));
    },
    async writeActivity(actor: string, action: string, subject: string) {
      await writeManagerPlan({
        sql: 'INSERT INTO management_activity(actor,action,subject,at) VALUES(?,?,?,?)',
        values: [actor, action, subject, now()],
      });
    },
    async writeWorldCrud<T extends WorldCrud>(command: T): Promise<WorldCrudResult<T>> {
      await scrubReady;
      const result = writer
        ? await writer.writeResult([{ worldCrud: command }])
        : inTransaction(database, () => applyWorldCrud(database, command));
      return result as WorldCrudResult<T>;
    },
    async writeEntityCrud<T extends EntityCrud>(command: T): Promise<EntityCrudResult<T>> {
      await scrubReady;
      const result = writer
        ? await writer.writeResult([{ entityCrud: command }])
        : inTransaction(database, () => applyEntityCrud(database, command));
      return result as EntityCrudResult<T>;
    },
    now,
    writeMarketRetention: async () => {
      await scrubReady;
      return writer
        ? Number(await writer.writeResult([{ compactMarketHistory: true }]))
        : inTransaction(database, () => compactMarketHistory(database));
    },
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
    resumeLeaguesDuringMaintenance: () => {
      if (busy && !runner) runner = start();
    },
    pause: (seasonId: string) => runner?.pause(seasonId),
    failed: (id: string) => runner?.failed(id) ?? false,
    close: async () => {
      closed = true;
      await scrubReady.catch(() => {});
      await stop();
      await checkpointRecovery;
      await stats.close();
      await worldReads.close();
      await writer?.close();
    },
  };
}

export type HostPlayback = ReturnType<typeof createHostPlayback>;
