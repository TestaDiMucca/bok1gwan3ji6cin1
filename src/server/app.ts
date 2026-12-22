import { ManagementError } from '#errors/custom-errors';
import { openInstallation } from '#server/world/lifecycle/installation';
import { worldRuntimeManager } from '#server/world/lifecycle/runtime';
import { registerWorldAdministration } from '#server/web/routes/worlds/routes';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { bindWorldAccounts } from '#server/world/lifecycle/account-ownership';
import { registerEditorAuth } from '#server/web/routes/management/auth';
import { DebugRequestLogController } from '#server/web/request-logging';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyServerOptions } from 'fastify';
import type { LeaguePacing } from '#server/baseball/league/running/slate-runner';
import type { AppStatus } from '#models/app-status';
import { closeAllSimulatorRuns } from '#server/baseball/offseason/simulator/runtime';
import { simulatorRoutesEnabled } from '#server/baseball/offseason/simulator/routes';

interface AppOptions {
  webRoot?: string;
  logger?: FastifyServerOptions['logger'];
  exhibitionPitchMs?: number;
  dataDirectory?: string;
  leaguePacing?: LeaguePacing;
  allowAdminBootstrap?: boolean;
  maintenanceMode?: boolean;
}

export function buildApp({
  webRoot,
  logger = false,
  exhibitionPitchMs = 1_500,
  dataDirectory,
  leaguePacing,
  maintenanceMode = false,
  allowAdminBootstrap = Boolean(webRoot),
}: AppOptions = {}) {
  const app = Fastify({
    logger,
    logController: new DebugRequestLogController(),
  });
  const installation = openInstallation(dataDirectory);
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ManagementError)
      return reply.code(error.statusCode).send({ error: error.message, fields: error.fields });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500)
      return reply.code(status).send({ error: (error as Error).message });
    app.log.error(error);
    return reply.code(500).send({ error: 'The world operation failed. Try again.' });
  });
  const authDb = openLeagueDatabase();
  bindWorldAccounts(authDb, installation.catalog, '');
  const authApp = Fastify({
    logger,
    logController: new DebugRequestLogController(),
  });
  registerEditorAuth(authApp, authDb, allowAdminBootstrap);
  const manager = worldRuntimeManager(installation, {
    logger,
    pacing: leaguePacing,
    maintenanceMode,
    exhibitionPitchMs,
    bootstrap: allowAdminBootstrap,
    debug: (fields, message) => app.log.debug(fields, message),
  });
  app.addHook('onReady', async () => {
    await authApp.ready();
    await manager.ready();
  });
  app.addHook('onClose', async () => {
    try {
      await manager.close();
    } finally {
      try {
        await closeAllSimulatorRuns();
      } finally {
        await authApp.close();
        authDb.close();
        installation.close();
      }
    }
  });
  app.get('/api/health', () => ({ status: 'ok' }));
  app.get('/api/status', (_request, reply): AppStatus => {
    reply.header('Cache-Control', 'no-store');
    return { maintenanceMode };
  });
  registerWorldAdministration(app, installation, manager, authDb);
  app.all<{ Params: { worldId: string } }>(
    '/api/worlds/:worldId/*',
    {
      onRequest: async (request, reply) => {
        const runtime = manager.get(request.params.worldId);
        if (!runtime) return reply.code(404).send({ error: 'world-not-found' });
        reply.hijack();
        runtime.app.server.emit('request', request.raw, reply.raw);
      },
    },
    async () => undefined,
  );
  app.all(
    '/api/*',
    {
      onRequest: async (request, reply) => {
        const runtime = manager.get('default');
        const target = runtime?.app ?? authApp;
        reply.hijack();
        target.server.emit('request', request.raw, reply.raw);
      },
    },
    async () => undefined,
  );

  if (webRoot) {
    app.register(fastifyStatic, { root: webRoot, index: false });
    const leaguePages = [
      '',
      '/schedule',
      '/games/:id',
      '/teams',
      '/teams/:id',
      '/standings',
      '/leaders',
      '/other',
      '/players/:id',
      '/playoffs',
    ];
    app.get<{ Params: { worldId: string } }>('/worlds/:worldId/*', (request, reply) => {
      if (!manager.get(request.params.worldId)) {
        const deleted = installation.catalog
          .prepare("SELECT 1 FROM worlds WHERE id=? AND status='deleting'")
          .get(request.params.worldId);
        if (deleted) {
          const next = installation.worlds[0];
          return reply.redirect(next ? `/worlds/${next.world.id}/world` : '/manage');
        }
        return reply.code(404).send({ error: 'world-not-found' });
      }
      return reply.sendFile('index.html', { cacheControl: false });
    });
    app.get<{ Params: { worldId: string } }>('/worlds/:worldId', (request, reply) => {
      if (!manager.get(request.params.worldId)) {
        const deleted = installation.catalog
          .prepare("SELECT 1 FROM worlds WHERE id=? AND status='deleting'")
          .get(request.params.worldId);
        if (deleted) {
          const next = installation.worlds[0];
          return reply.redirect(next ? `/worlds/${next.world.id}/world` : '/manage');
        }
        return reply.code(404).send({ error: 'world-not-found' });
      }
      return reply.sendFile('index.html', { cacheControl: false });
    });
    for (const path of [
      '/',
      '/managers/:id',
      '/coaches/:id',
      '/umpires/:id',
      '/manage/coaches',
      '/manage/coaches/:id',
      '/manage/managers',
      '/manage/managers/:id',
      '/world',
      '/world/rail',
      '/players',
      '/players/:id',
      '/player/:id',
      '/cities/:id',
      '/parks/:id',
      '/cities/:id/economy',
      '/teams',
      '/teams/:id',
      '/sign-in',
      '/settings',
      '/admin',
      '/admin/accounts',
      '/manage',
      '/manage/world',
      '/manage/world/civic',
      '/manage/characters',
      '/manage/characters/civic',
      '/manage/characters/presidents',
      '/manage/characters/umpires',
      '/manage/characters/umpires/:id',
      '/manage/farms',
      '/manage/world/settings',
      '/manage/world/cities/:id',
      '/manage/scrub',
      '/manage/leagues',
      '/manage/leagues/:id',
      '/manage/players',
      '/manage/players/:player',
      '/manage/teams',
      '/manage/teams/:id',
      '/manage/teams/:id/players/:player',
      '/stats',
      '/scrub',
      '/scrub/players',
      '/leagues',
      '/exhibition',
      '/exhibition/tournament',
      '/exhibition/tournament/games/:id',
      '/exhibition/portraits',
      '/exhibition/scenarios',
      '/exhibition/scenarios/:id',
      ...leaguePages.map((page) => `/league${page}`),
      ...leaguePages.map((page) => `/leagues/:leagueId${page}`),
    ]) {
      app.get(path, (_request, reply) => reply.sendFile('index.html', { cacheControl: false }));
    }
    if (simulatorRoutesEnabled())
      app.get('/manage/offseason-simulator', (_request, reply) =>
        reply.sendFile('index.html', { cacheControl: false }),
      );
  }

  return app;
}
