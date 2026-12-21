import { registerStats } from '#server/baseball/statistics/routes';
import { registerScrub } from '#server/baseball/simulation/scrub/runtime/routes';
import { registerCities } from '#server/web/routes/cities/routes';
import type { FastifyInstance } from 'fastify';
import { registerPlayers } from '#server/web/routes/players/routes';
import { registerArtwork } from '#server/web/routes/management/artwork';
import { registerExhibition } from '#server/web/routes/exhibition/routes';
import { registerLeague } from '#server/web/routes/league/routes';
import { registerManagement } from '#server/web/routes/management/routes';
import { fieldInactiveDelayMs } from '#server/baseball/simulation/games/field-view-delay';
import { effectiveLeaguePlayback } from '#server/application/management/playback-settings';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import type { LeaguePacing } from '#server/baseball/league/running/slate-runner';
import type { WorldStorage } from './installation.ts';
import { worldRoutes } from './route-scope.ts';
import {
  registerOffseasonSimulator,
  simulatorRoutesEnabled,
} from '#server/baseball/offseason/simulator/routes';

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
      const previewRequest =
        _req.method === 'POST' && _req.url.split('?')[0].endsWith('/exhibition/preview');
      if (
        host.simulationsPaused() &&
        _req.method !== 'GET' &&
        _req.url.includes('/exhibition') &&
        !previewRequest
      )
        return reply.code(409).send({ error: 'Simulation is paused.' });
    });
    registerArtwork(routes, database, host.busy, host.renderArtwork);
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
    if (simulatorRoutesEnabled()) registerOffseasonSimulator(routes, database, world.id);
    registerStats(routes, database);
    registerScrub(routes, database, host, pacing?.now);
    registerPlayers(routes, database);
    registerCities(routes, database, host.ensureRail);
  });
}
