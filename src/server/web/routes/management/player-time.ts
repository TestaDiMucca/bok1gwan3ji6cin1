import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { requireSession } from './auth.ts';
import { readPlayerTime } from '#server/baseball/players/time/admin';

export function registerPlayerTimeManagement(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  const path = '/api/manage/players/:id/time';
  app.get<{ Params: { id: string } }>(path, (req, reply) => {
    requireSession(db, req, true);
    return reply.header('cache-control', 'no-store').send(readPlayerTime(db, req.params.id));
  });
  app.put<{ Params: { id: string } }>(path, async (req, reply) => {
    const { account } = requireSession(db, req, true);
    const result = await host.writeWorldCrud({
      kind: 'player-time',
      id: req.params.id,
      actor: account.username,
      input: req.body,
    });
    return reply.header('cache-control', 'no-store').send(result);
  });
}
