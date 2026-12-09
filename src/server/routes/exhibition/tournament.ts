import type { FastifyInstance } from 'fastify';
import { createExhibitionTournament } from '#server/exhibition/tournament';

export function registerTournament(
  app: FastifyInstance,
  pitchMs: () => number,
  fieldDelayMs: () => number = () => 2_000,
  paused: () => boolean = () => false,
): void {
  let session: ReturnType<typeof createExhibitionTournament> | undefined;
  const tournament = () =>
    (session ??= createExhibitionTournament(pitchMs, (error) => app.log.error(error), paused));
  app.addHook('onClose', async () => {
    await session?.close();
  });

  app.get('/api/exhibition/tournament', (_request, reply) =>
    reply.header('cache-control', 'no-store').send(tournament().read()),
  );
  app.post('/api/exhibition/tournament/start', (_request, reply) =>
    reply.header('cache-control', 'no-store').send(tournament().start()),
  );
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
    ({ params, query }, reply) => {
      const update = tournament().readGame(params.id, query.after);
      if (!update) return reply.code(404).send({ error: 'game-not-found' });
      return reply.header('cache-control', 'no-store').send({
        ...update,
        phase: 'postseason',
        fieldInactiveDelayMs: fieldDelayMs(),
      });
    },
  );
}
