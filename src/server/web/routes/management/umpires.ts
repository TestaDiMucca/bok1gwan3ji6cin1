import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { manageUmpires, readManagedUmpire } from '#server/baseball/umpires/management';
import { requireSession } from './auth.ts';

export function registerUmpires(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  app.get<{ Querystring: { league?: string } }>('/api/manage/umpires', (req) => {
    requireSession(db, req, true);
    return manageUmpires(db, Date.now(), req.query.league);
  });
  app.get<{ Params: { id: string } }>('/api/manage/umpires/crews/:id', (req) => {
    requireSession(db, req, true);
    return readManagedUmpire(db, req.params.id, Date.now());
  });
  app.put<{ Params: { id: string } }>('/api/manage/umpires/crews/:id', (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'umpire-rename',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.put<{ Params: { id: string } }>('/api/manage/umpires/games/:id', (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'umpire-assign',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
}
