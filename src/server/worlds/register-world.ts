import { registerStats } from '#server/statistics/routes';
import { registerScrub } from '#server/scrub/runtime/routes';
import { registerCities } from '#server/routes/cities/routes';
import type { FastifyInstance } from 'fastify';
import { registerPlayers } from '#server/routes/players/routes';
import { registerArtwork } from '#server/routes/management/artwork';
import { registerExhibition } from '#server/routes/exhibition/routes';
import { registerLeague } from '#server/routes/league/routes';
import { registerManagement } from '#server/routes/management/routes';
import { fieldInactiveDelayMs } from '#server/games/field-view-delay';
import { effectiveLeaguePlayback } from '#server/management/playback-settings';
import type { HostPlayback } from '#server/league/running/host-playback';
import type { LeaguePacing } from '#server/league/running/slate-runner';
import type { WorldStorage } from './installation.ts';
import { worldRoutes } from './route-scope.ts';

export function registerWorld(
  app: FastifyInstance,
  context: WorldStorage,
  host: HostPlayback,
  directBootstrap: boolean,
  pacing?: LeaguePacing,
) {
  const { database, world } = context;
  void app.register(async (scope) => {
    const routes = worldRoutes(scope, world.id, world.isDefault);
    scope.addHook('onRequest', async (_req, reply) => {
      reply.header('X-Baseball-World', world.id);
      if (host.simulationsPaused() && _req.method !== 'GET' && _req.url.includes('/exhibition'))
        return reply.code(409).send({ error: 'Simulation is paused.' });
    });
    registerArtwork(routes, database, host.busy);
    registerExhibition(
      routes,
      database,
      () => host.settings().exhibitionPitchMs,
      () => fieldInactiveDelayMs(host.settings().roundPauseMs),
      host.simulationsPaused,
    );
    registerLeague(
      routes,
      database,
      host.failed,
      pacing?.now,
      (leagueId) =>
        fieldInactiveDelayMs(
          effectiveLeaguePlayback(database, leagueId, host.settings()).roundPauseMs,
        ),
      host.simulationsPaused,
    );
    registerManagement(routes, database, directBootstrap, host);
    registerStats(routes, database);
    registerScrub(routes, database, host, pacing?.now);
    registerPlayers(routes, database);
    registerCities(routes, database);
  });
}
