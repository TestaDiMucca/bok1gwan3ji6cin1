import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { requireSession } from './auth.ts';
import { activity } from '#server/management/accounts';
import { object } from '#server/management/errors';
import {
  readCreation,
  listCreations,
  storeCreation,
  deleteCreation,
} from '#server/management/creation/repository';
import {
  previewCreation,
  previewTeam,
  previewPlayer,
  creationOptions,
} from '#server/management/creation/generation';
import { validateCreation } from '#server/management/creation/validation';
import { completeCreation } from '#server/management/creation/completion';
import { invalid } from '#server/management/errors';

export function registerLeagueCreations(app: FastifyInstance, db: DatabaseSync) {
  const path = '/api/manage/league-creations';
  app.get(path, (req) => {
    requireSession(db, req);
    return listCreations(db);
  });
  app.get(`${path}/options`, (req) => {
    requireSession(db, req);
    return creationOptions(db);
  });
  app.post(`${path}/preview`, (req) => {
    requireSession(db, req);
    return previewCreation(db, req.body);
  });
  app.post(`${path}/team-preview`, { bodyLimit: 5_000_000 }, (req) => {
    requireSession(db, req);
    const row = object(req.body),
      config = validateCreation(row.configuration);
    const team = config.teams.find(({ id }) => id === row.teamId);
    if (!team) invalid('Choose a staged club.');
    return previewTeam(db, config, team);
  });
  app.post(`${path}/player-preview`, { bodyLimit: 5_000_000 }, (req) => {
    requireSession(db, req);
    const row = object(req.body);
    return previewPlayer(db, validateCreation(row.configuration), row.player);
  });
  app.get<{ Params: { id: string } }>(`${path}/:id`, (req) => {
    requireSession(db, req);
    return readCreation(db, req.params.id);
  });
  app.put<{ Params: { id: string } }>(`${path}/:id`, { bodyLimit: 5_000_000 }, (req) => {
    requireSession(db, req);
    const row = object(req.body);
    return storeCreation(db, req.params.id, row.revision, row.configuration);
  });
  app.delete<{ Params: { id: string } }>(`${path}/:id`, (req, reply) => {
    requireSession(db, req);
    deleteCreation(db, req.params.id, object(req.body).revision);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>(
    `${path}/:id/complete`,
    { bodyLimit: 5_000_000 },
    (req, reply) => {
      const { account } = requireSession(db, req);
      const league = completeCreation(db, req.params.id, req.body);
      activity(db, account.username, 'Completed league setup', league.id);
      return reply.code(201).send(league);
    },
  );
}
