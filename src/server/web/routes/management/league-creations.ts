import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { requireSession } from './auth.ts';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { readCreation, listCreations } from '#server/application/management/creation/repository';

export function registerLeagueCreations(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  const path = '/api/manage/league-creations';
  app.get(path, (req) => {
    requireSession(db, req);
    return listCreations(db);
  });
  app.get(`${path}/options`, (req) => {
    requireSession(db, req);
    return host.preview({ kind: 'options' });
  });
  app.post(`${path}/preview`, (req) => {
    requireSession(db, req);
    return host.preview({ kind: 'creation', input: req.body });
  });
  app.post(`${path}/team-preview`, { bodyLimit: 5_000_000 }, (req) => {
    requireSession(db, req);
    return host.preview({ kind: 'team', input: req.body });
  });
  app.post(`${path}/club-preview`, { bodyLimit: 5_000_000 }, (req) => {
    requireSession(db, req);
    return host.preview({ kind: 'club', input: req.body });
  });
  app.post(`${path}/rosters-preview`, { bodyLimit: 5_000_000 }, (req) => {
    requireSession(db, req);
    return host.preview({ kind: 'rosters', input: req.body });
  });
  app.post(`${path}/player-preview`, { bodyLimit: 5_000_000 }, (req) => {
    requireSession(db, req);
    return host.preview({ kind: 'player', input: req.body });
  });
  app.get<{ Params: { id: string } }>(`${path}/:id`, (req) => {
    requireSession(db, req);
    return readCreation(db, req.params.id);
  });
  app.put<{ Params: { id: string } }>(`${path}/:id`, { bodyLimit: 5_000_000 }, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'creation-save',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.delete<{ Params: { id: string } }>(`${path}/:id`, async (req, reply) => {
    const { account } = requireSession(db, req);
    await host.writeEntityCrud({
      kind: 'creation-delete',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>(
    `${path}/:id/complete`,
    { bodyLimit: 5_000_000 },
    async (req, reply) => {
      const { account } = requireSession(db, req);
      const league = await host.writeEntityCrud({
        kind: 'creation-complete',
        actor: account.username,
        id: req.params.id,
        input: req.body,
      });
      return reply.code(201).send(league);
    },
  );
}
