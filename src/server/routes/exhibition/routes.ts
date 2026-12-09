import type { FastifyInstance } from 'fastify';
import { exhibitionScenarios } from '#fixtures/exhibition-scenarios';
import { createExhibitionSession } from '#server/exhibition/session';
import { registerTournament } from './tournament.ts';

export function registerExhibition(
  app: FastifyInstance,
  pitchMs: () => number,
  fieldDelayMs: () => number = () => 2_000,
  paused: () => boolean = () => false,
) {
  registerTournament(app, pitchMs, fieldDelayMs, paused);
  const onError = (error: unknown) => app.log.error(error);
  const session = createExhibitionSession(pitchMs, onError, undefined, paused);
  const scenarios = new Map<string, ReturnType<typeof createExhibitionSession>>(
    exhibitionScenarios.map(
      (scenario) =>
        [scenario.id, createExhibitionSession(pitchMs, onError, scenario, paused)] as const,
    ),
  );
  app.addHook('onClose', (_instance, done) => {
    session.close();
    for (const scenario of scenarios.values()) scenario.close();
    done();
  });

  app.get<{ Querystring: { after?: number } }>(
    '/api/exhibition',
    {
      schema: {
        querystring: { type: 'object', properties: { after: { type: 'integer', minimum: 0 } } },
      },
    },
    (request, reply) => {
      return reply
        .header('Cache-Control', 'no-store')
        .send({ ...session.read(request.query.after), fieldInactiveDelayMs: fieldDelayMs() });
    },
  );

  app.post('/api/exhibition/start', (_request, reply) => {
    return reply
      .header('Cache-Control', 'no-store')
      .send({ ...session.start(), fieldInactiveDelayMs: fieldDelayMs() });
  });

  app.get('/api/exhibition/scenarios', (_request, reply) => {
    return reply
      .header('Cache-Control', 'no-store')
      .send(exhibitionScenarios.map(({ id, label }) => ({ id, label })));
  });

  app.get<{ Params: { id: string }; Querystring: { after?: number } }>(
    '/api/exhibition/scenarios/:id',
    {
      schema: {
        querystring: { type: 'object', properties: { after: { type: 'integer', minimum: 0 } } },
      },
    },
    ({ params, query }, reply) => {
      const scenario = scenarios.get(params.id);
      return scenario
        ? reply
            .header('Cache-Control', 'no-store')
            .send({ ...scenario.read(query.after), fieldInactiveDelayMs: fieldDelayMs() })
        : reply.code(404).send({ error: 'scenario-not-found' });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/exhibition/scenarios/:id/start',
    ({ params }, reply) => {
      const scenario = scenarios.get(params.id);
      return scenario
        ? reply
            .header('Cache-Control', 'no-store')
            .send({ ...scenario.start(), fieldInactiveDelayMs: fieldDelayMs() })
        : reply.code(404).send({ error: 'scenario-not-found' });
    },
  );
}
