import { registerArtwork } from '#server/routes/management/artwork';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { registerExhibition } from '#server/routes/exhibition/routes';
import type { LeaguePacing } from '#server/league/running/slate-runner';
import { createHostPlayback } from '#server/league/running/host-playback';
import { registerLeague } from '#server/routes/league/routes';
import { registerManagement } from '#server/routes/management/routes';
import { openLeagueDatabase } from '#server/storage/database';

interface AppOptions {
  webRoot?: string;
  logger?: FastifyServerOptions['logger'];
  exhibitionPitchMs?: number;
  dataDirectory?: string;
  leaguePacing?: LeaguePacing;
  allowAdminBootstrap?: boolean;
}

export function buildApp({
  webRoot,
  logger = false,
  exhibitionPitchMs = 1_500,
  dataDirectory,
  leaguePacing,
  allowAdminBootstrap = Boolean(webRoot),
}: AppOptions = {}) {
  const app = Fastify({ logger });
  const database = openLeagueDatabase(dataDirectory);
  const host = createHostPlayback(
    database,
    dataDirectory,
    leaguePacing,
    exhibitionPitchMs,
    (error) => app.log.error(error),
  );
  registerArtwork(app, database, host.busy);
  app.addHook('onClose', async () => {
    await host.close();
    database.close();
  });
  app.get('/api/health', () => ({ status: 'ok' }));
  registerExhibition(app, () => host.settings().exhibitionPitchMs);
  registerLeague(app, database, host.failed, leaguePacing?.now);
  registerManagement(app, database, allowAdminBootstrap, host);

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
      '/players/:id',
      '/playoffs',
    ];
    for (const path of [
      '/',
      '/world',
      '/sign-in',
      '/admin',
      '/admin/accounts',
      '/manage',
      '/manage/world',
      '/manage/leagues',
      '/manage/leagues/:id',
      '/manage/players',
      '/manage/players/:player',
      '/manage/teams/:id',
      '/manage/teams/:id/players/:player',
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
  }

  return app;
}
