import Fastify, { type FastifyServerOptions } from 'fastify';
import type { LeaguePacing } from '#server/baseball/league/running/slate-runner';
import { createHostPlayback } from '#server/baseball/league/running/host-playback';
import { recordPlaybackPause } from '#server/baseball/league/running/world-pause-timing';
import { registerWorld } from './register-world.ts';
import type { openInstallation, WorldStorage } from './installation.ts';
import { catalogWorlds } from './catalog.ts';
import { removeWorldFiles } from './deletion.ts';
import { conflict } from '#server/application/management/errors';
import { DebugRequestLogController } from '#server/web/request-logging';
import { nightlyCleanupDelay } from '#server/world/temporary-events/repository';
import { hasDefaultFarmProvisioningWork } from '#server/baseball/farms/provisioning/default-farms';
import { retryBackgroundJob } from '#server/infrastructure/background/retry';
import { isSqliteBusy } from '#server/infrastructure/storage/sqlite-errors';
import { prepareCivicExchange } from '#server/world/civic/templates';

type Installation = ReturnType<typeof openInstallation>;
export interface RuntimeOptions {
  logger?: FastifyServerOptions['logger'];
  debug?: (fields: Record<string, unknown>, message: string) => void;
  pacing?: LeaguePacing;
  maintenanceMode?: boolean;
  exhibitionPitchMs: number;
  bootstrap: boolean;
}
export function worldRuntimeManager(installation: Installation, options: RuntimeOptions) {
  const runtimes = new Map<
    string,
    {
      context: WorldStorage;
      app: ReturnType<typeof Fastify>;
      host: ReturnType<typeof createHostPlayback>;
    }
  >();
  const pending = new Set<string>();
  const now = options.pacing?.now ?? Date.now;
  let closed = false;
  let temporaryEventCleanup: ReturnType<typeof setTimeout> | undefined;
  function phase(id: string, status: string, pausedAt?: number) {
    installation.catalog
      .prepare(
        'INSERT INTO world_lifecycle(world_id,phase,paused_at) VALUES(?,?,?) ON CONFLICT(world_id) DO UPDATE SET phase=excluded.phase,paused_at=coalesce(excluded.paused_at,world_lifecycle.paused_at)',
      )
      .run(id, status, pausedAt ?? null);
    installation.catalog
      .prepare('UPDATE worlds SET status=? WHERE id=?')
      .run(status === 'running' ? 'running' : status === 'deleting' ? 'deleting' : 'paused', id);
  }
  function scheduleTemporaryEventCleanup() {
    if (closed || temporaryEventCleanup) return;
    temporaryEventCleanup = setTimeout(
      () =>
        void (async () => {
          for (const runtime of runtimes.values()) {
            try {
              await retryBackgroundJob(() => runtime.host.cleanupTemporaryEvents(now()), {
                shouldRetry: isSqliteBusy,
              });
            } catch (error) {
              runtime.app.log.error({ err: error }, 'Temporary event cleanup failed.');
            }
          }
          temporaryEventCleanup = undefined;
          if (!closed) scheduleTemporaryEventCleanup();
        })(),
      nightlyCleanupDelay(),
    );
    temporaryEventCleanup.unref();
  }
  async function open(context: WorldStorage) {
    const child = Fastify({
      logger: options.logger ?? false,
      logController: new DebugRequestLogController(),
    });
    const host = createHostPlayback(
      context.database,
      context.directory,
      options.pacing,
      options.exhibitionPitchMs,
      (error) => child.log.error(error),
      context.world.status !== 'running',
      options.maintenanceMode,
      (fields, message) => child.log.info({ worldId: context.world.id, ...fields }, message),
      async () => {
        const exchange = prepareCivicExchange(
          context.database,
          installation.catalog,
          context.world.id,
        );
        await host.writeCivicExchange(exchange);
      },
    );
    try {
      await retryBackgroundJob(() => host.cleanupTemporaryEvents(now(), true), {
        shouldRetry: isSqliteBusy,
      });
    } catch (error) {
      child.log.error({ err: error, worldId: context.world.id }, 'World startup cleanup failed.');
    }
    child.addHook('onClose', async () => {
      await host.close();
    });
    let farmProvisioningTimer: ReturnType<typeof setTimeout> | undefined;
    let farmProvisioningBusy = false;
    const scheduleFarmProvisioning = (delay = 0) => {
      if (farmProvisioningTimer || !hasDefaultFarmProvisioningWork(context.database)) return;
      farmProvisioningTimer = setTimeout(async () => {
        farmProvisioningTimer = undefined;
        if (farmProvisioningBusy) return scheduleFarmProvisioning(100);
        farmProvisioningBusy = true;
        let nextDelay = 100;
        try {
          await retryBackgroundJob(() => host.writeFarmProvisioning(), {
            shouldRetry: isSqliteBusy,
          });
        } catch (error) {
          nextDelay = 5_000;
          child.log.error({ err: error, worldId: context.world.id }, 'Farm provisioning failed.');
        } finally {
          farmProvisioningBusy = false;
          scheduleFarmProvisioning(nextDelay);
        }
      }, delay);
      farmProvisioningTimer.unref();
    };
    child.addHook('onClose', async () => clearTimeout(farmProvisioningTimer));
    try {
      registerWorld(child, context, host, options.bootstrap, options.pacing);
      await child.ready();
      const runtime = { context, app: child, host };
      runtimes.set(context.world.id, runtime);
      scheduleFarmProvisioning();
      const saved = installation.catalog
        .prepare('SELECT phase,paused_at FROM world_lifecycle WHERE world_id=?')
        .get(context.world.id);
      if (saved?.phase === 'pausing') {
        const at = recordPlaybackPause(context.database, Number(saved.paused_at ?? now()));
        phase(context.world.id, 'paused', at);
      }
      if (saved?.phase === 'resuming') {
        await host.resumeWorld(Number(saved.paused_at));
        phase(context.world.id, 'running');
      }
      child.log.info(
        {
          event: 'opened',
          worldId: context.world.id,
          worldName: context.world.name,
          maintenanceMode: Boolean(options.maintenanceMode),
        },
        'World runtime opened.',
      );
      scheduleTemporaryEventCleanup();
      return runtime;
    } catch (error) {
      await child.close();
      throw error;
    }
  }
  async function exclusive<T>(id: string, work: () => Promise<T>) {
    if (pending.has(id)) conflict('A world operation is already in progress.');
    pending.add(id);
    try {
      return await work();
    } finally {
      pending.delete(id);
    }
  }
  async function pause(id: string) {
    return exclusive(id, async () => {
      const runtime = runtimes.get(id);
      if (!runtime) conflict('World is not available.');
      if (runtime.host.busy()) conflict('Wait for world maintenance to finish.');
      phase(id, 'pausing', now());
      const at = await runtime.host.pauseWorld();
      phase(id, 'paused', at);
      runtime.app.log.debug({ event: 'paused', worldId: id }, 'World paused.');
    });
  }
  async function resume(id: string) {
    return exclusive(id, async () => {
      const runtime = runtimes.get(id);
      if (!runtime) conflict('World is not available.');
      const saved = installation.catalog
        .prepare('SELECT paused_at FROM world_lifecycle WHERE world_id=?')
        .get(id);
      if (!runtime.host.paused()) return;
      const at = Number(saved?.paused_at ?? now());
      phase(id, 'resuming', at);
      await runtime.host.resumeWorld(at);
      phase(id, 'running');
      runtime.app.log.debug({ event: 'resumed', worldId: id }, 'World resumed.');
    });
  }
  async function remove(id: string) {
    return exclusive(id, async () => {
      const world = catalogWorlds(installation.catalog).find((value) => value.id === id);
      if (!world) conflict('World is not available.');
      const runtime = runtimes.get(id);
      if (runtime?.host.busy()) conflict('Wait for world maintenance to finish.');
      phase(id, 'deleting');
      runtimes.delete(id);
      await runtime?.app.close();
      installation.release(id);
      await removeWorldFiles(installation.directory, world);
      installation.catalog.prepare('DELETE FROM world_editors WHERE world_id=?').run(id);
      installation.catalog
        .prepare(
          `UPDATE civic_templates SET payload=json_set(payload,'$.origin',NULL)
        WHERE json_extract(payload,'$.origin.worldId')=?`,
        )
        .run(id);
      options.debug?.(
        { job: 'world-deletion', event: 'completed', worldId: id, worldName: world.name },
        'World deleted.',
      );
    });
  }
  async function openNew(
    world: WorldStorage['world'],
    ...args: Parameters<Installation['openNew']> extends [unknown, ...infer Rest] ? Rest : never
  ) {
    return exclusive(world.id, async () => open(await installation.openNew(world, ...args)));
  }
  return {
    get: (id: string) => runtimes.get(id),
    open,
    openNew,
    pause,
    resume,
    remove,
    async ready() {
      for (const world of catalogWorlds(installation.catalog))
        if (world.status === 'deleting') await remove(world.id);
      for (const context of [...installation.worlds]) await open(context);
    },
    async close() {
      closed = true;
      clearTimeout(temporaryEventCleanup);
      const results = await Promise.allSettled(
        [...runtimes.values()].map((runtime) => runtime.app.close()),
      );
      const failed = results.find((result) => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    },
  };
}
