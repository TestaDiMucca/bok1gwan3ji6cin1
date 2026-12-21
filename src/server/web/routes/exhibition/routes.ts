import type { FastifyInstance } from 'fastify';
import { exhibitionScenarios } from '#fixtures/exhibition-scenarios';
import { createExhibitionSession } from '#server/baseball/simulation/exhibition/session';
import { spectatorFixture } from '#server/baseball/simulation/games/spectator-fixture';
import { freezeWorldExhibition, readExhibitionSetup } from '#server/baseball/simulation/exhibition/world-teams';
import { gameModifierKinds } from '#models/game-modifiers';
import type { ExhibitionSelection } from '#models/exhibition-setup';
import { conflict, invalid, object } from '#server/application/management/errors';
import type { DatabaseSync } from 'node:sqlite';
import { registerTournament } from './tournament.ts';
import { canViewAdminGameDetails } from '#server/web/routes/management/auth';

export function registerExhibition(
  app: FastifyInstance,
  database: DatabaseSync,
  pitchMs: () => number,
  fieldDelayMs: () => number = () => 2_000,
  paused: () => boolean = () => false,
) {
  registerTournament(app, database, pitchMs, fieldDelayMs, paused);
  const onError = (error: unknown) => app.log.error(error);
  let session = createExhibitionSession(pitchMs, onError, undefined, paused);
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
      const update = session.read(request.query.after);
      return reply.header('Cache-Control', 'no-store').send({
        ...update,
        ...(canViewAdminGameDetails(database, request) && {
          adminModifiers: session.adminModifiers(),
        }),
        fieldInactiveDelayMs: fieldDelayMs(),
      });
    },
  );

  app.get('/api/exhibition/setup', (_request, reply) => {
    return reply.header('Cache-Control', 'no-store').send(readExhibitionSetup(database));
  });

  app.post<{ Body: unknown }>('/api/exhibition/preview', (request, reply) => {
    const game = freezeWorldExhibition(database, parseSelection(request.body));
    const { away, home } = spectatorFixture(game.fixture);
    return reply.header('Cache-Control', 'no-store').send({ away, home });
  });

  app.post<{ Body: unknown }>('/api/exhibition/start', (request, reply) => {
    if (session.read().snapshot.status === 'waiting') {
      const setup = readExhibitionSetup(database);
      const selection =
        request.body === undefined
          ? setup.away && setup.home
            ? {
                away: setup.away,
                home: setup.home,
                designatedHitter: setup.designatedHitter,
                regulationInnings: 9,
                modifier: 'none' as const,
              }
            : undefined
          : parseSelection(request.body);
      if (selection) {
        if (!setup.away || !setup.home) conflict('There are not two available teams.');
        const game = freezeWorldExhibition(database, selection);
        session.close();
        session = createExhibitionSession(pitchMs, onError, undefined, paused, game);
      }
    }
    const update = session.start();
    return reply.header('Cache-Control', 'no-store').send({
      ...update,
      ...(canViewAdminGameDetails(database, request) && {
        adminModifiers: session.adminModifiers(),
      }),
      fieldInactiveDelayMs: fieldDelayMs(),
    });
  });

  app.post('/api/exhibition/reset', (request, reply) => {
    const snapshot = session.read().snapshot;
    if (snapshot.status === 'waiting')
      return reply
        .header('Cache-Control', 'no-store')
        .send({ ...session.read(), fieldInactiveDelayMs: fieldDelayMs() });
    if (snapshot.status !== 'final' || snapshot.lifecycle)
      conflict('The exhibition must be complete before it can be reset.');
    session.close();
    session = createExhibitionSession(pitchMs, onError, undefined, paused);
    const update = session.read();
    return reply.header('Cache-Control', 'no-store').send({
      ...update,
      ...(canViewAdminGameDetails(database, request) && {
        adminModifiers: session.adminModifiers(),
      }),
      fieldInactiveDelayMs: fieldDelayMs(),
    });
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
    (request, reply) => {
      const { params, query } = request;
      const scenario = scenarios.get(params.id);
      return scenario
        ? reply.header('Cache-Control', 'no-store').send({
            ...scenario.read(query.after),
            ...(canViewAdminGameDetails(database, request) && {
              adminModifiers: scenario.adminModifiers(),
            }),
            fieldInactiveDelayMs: fieldDelayMs(),
          })
        : reply.code(404).send({ error: 'scenario-not-found' });
    },
  );

  app.post<{ Params: { id: string } }>('/api/exhibition/scenarios/:id/start', (request, reply) => {
    const { params } = request;
    const scenario = scenarios.get(params.id);
    return scenario
      ? reply.header('Cache-Control', 'no-store').send({
          ...scenario.start(),
          ...(canViewAdminGameDetails(database, request) && {
            adminModifiers: scenario.adminModifiers(),
          }),
          fieldInactiveDelayMs: fieldDelayMs(),
        })
      : reply.code(404).send({ error: 'scenario-not-found' });
  });
}

function parseSelection(input: unknown): ExhibitionSelection {
  const selection = object(input);
  const modifier =
    selection.modifier === 'none'
      ? 'none'
      : gameModifierKinds.find((kind) => kind === selection.modifier);
  if (
    typeof selection.away !== 'string' ||
    !selection.away ||
    typeof selection.home !== 'string' ||
    !selection.home ||
    typeof selection.designatedHitter !== 'boolean' ||
    typeof selection.regulationInnings !== 'number' ||
    !Number.isSafeInteger(selection.regulationInnings) ||
    selection.regulationInnings < 1 ||
    selection.regulationInnings > 9 ||
    !modifier
  )
    invalid('Choose valid exhibition teams, rules, and modifier.');
  return {
    away: selection.away,
    home: selection.home,
    designatedHitter: selection.designatedHitter,
    regulationInnings: selection.regulationInnings,
    modifier,
  };
}
