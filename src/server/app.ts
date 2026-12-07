import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { registerExhibition } from '#server/routes/exhibition/routes';
import { startSlateRunner, type LeaguePacing } from '#server/league/slate-runner';
import { registerLeague } from '#server/routes/league/routes';
import { openLeagueDatabase } from '#server/storage/database';

interface AppOptions {
  webRoot?: string;
  logger?: FastifyServerOptions['logger'];
  exhibitionPitchMs?: number;
  dataDirectory?: string;
  leaguePacing?: LeaguePacing;
}

export function buildApp({ webRoot, logger = false, exhibitionPitchMs = 1_500, dataDirectory, leaguePacing }: AppOptions = {}) {
  const app = Fastify({ logger });
  const database = openLeagueDatabase(dataDirectory);
  const runner = dataDirectory && leaguePacing ? startSlateRunner(
    database, resolve(dataDirectory, 'world.sqlite'), leaguePacing, (error) => app.log.error(error),
  ) : undefined;
  app.addHook('onClose', async () => {
    await runner?.close();
    database.close();
  });
  app.get('/api/health', () => ({ status: 'ok' }));
  registerExhibition(app, exhibitionPitchMs);
  registerLeague(app, database, runner?.failed, leaguePacing?.now);

  if (webRoot) {
    app.register(fastifyStatic, { root: webRoot, index: false });
    const leaguePages = ['', '/schedule', '/games/:id', '/teams', '/teams/:id', '/standings', '/leaders', '/players/:id', '/playoffs'];
    for (const path of ['/', '/leagues', '/exhibition', '/exhibition/tournament', '/exhibition/tournament/games/:id',
      '/exhibition/scenarios', '/exhibition/scenarios/:id', ...leaguePages.map((page) => `/league${page}`),
      ...leaguePages.map((page) => `/leagues/:leagueId${page}`)]) {
      app.get(path, (_request, reply) => reply.sendFile('index.html', { cacheControl: false }));
    }
  }

  return app;
}
