import type { FastifyInstance } from 'fastify';
import { bracketSizes } from '#helpers/bracket/seeded-bracket';
import { createExhibitionTournament } from '#server/baseball/simulation/exhibition/tournament';
import type { DatabaseSync } from 'node:sqlite';
import { canViewAdminGameDetails } from '#server/web/routes/management/auth';

export function registerTournament(
  app: FastifyInstance,
  database: DatabaseSync,
  pitchMs: () => number,
  fieldDelayMs: () => number = () => 2_000,
  paused: () => boolean = () => false,
): void {
  let session: ReturnType<typeof createExhibitionTournament> | undefined;
  const tournament = () =>
    (session ??= createExhibitionTournament(
      pitchMs,
      (error) => app.log.error(error),
      paused,
      database,
    ));
  app.addHook('onClose', async () => {
    await session?.close();
  });

  app.get('/api/exhibition/tournament', (_request, reply) =>
    reply.header('cache-control', 'no-store').send(tournament().read()),
  );
  app.put<{ Body: { teams: number } }>(
    '/api/exhibition/tournament',
    {
      schema: {
        body: {
          type: 'object',
          required: ['teams'],
          properties: { teams: { type: 'integer', enum: [...bracketSizes] } },
          additionalProperties: false,
        },
      },
    },
    ({ body }, reply) => {
      const update = tournament().setTeams(body.teams);
      if (!update) return reply.code(409).send({ error: 'teams-not-changeable' });
      return reply.header('cache-control', 'no-store').send(update);
    },
  );
  app.post('/api/exhibition/tournament/start', (_request, reply) =>
    reply.header('cache-control', 'no-store').send(tournament().start()),
  );
  app.put<{ Body: { selected: string[] } }>(
    '/api/exhibition/tournament/selection',
    {
      schema: {
        body: {
          type: 'object',
          required: ['selected'],
          properties: { selected: { type: 'array', items: { type: 'string', minLength: 1 } } },
          additionalProperties: false,
        },
      },
    },
    ({ body }, reply) => {
      const update = tournament().setSelection(body.selected);
      if (!update) return reply.code(409).send({ error: 'invalid-selection' });
      return reply.header('cache-control', 'no-store').send(update);
    },
  );
  app.post('/api/exhibition/tournament/reset', (_request, reply) => {
    const update = tournament().reset();
    if (!update) return reply.code(409).send({ error: 'tournament-not-complete' });
    return reply.header('cache-control', 'no-store').send(update);
  });
  app.get<{ Params: { id: string }; Querystring: { after?: number } }>(
    '/api/exhibition/tournament/games/:id',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: { after: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER } },
        },
      },
    },
    (request, reply) => {
      const { params, query } = request;
      const update = tournament().readGame(params.id, query.after);
      if (!update) return reply.code(404).send({ error: 'game-not-found' });
      const { adminModifiers, ...publicUpdate } = update;
      return reply.header('cache-control', 'no-store').send({
        ...publicUpdate,
        ...(canViewAdminGameDetails(database, request) && { adminModifiers }),
        phase: 'postseason',
        fieldInactiveDelayMs: fieldDelayMs(),
      });
    },
  );
}
