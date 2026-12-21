import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { readCivicFigures, readCivicVisits } from '#server/world/civic/repository';
import { readInterests } from '#server/baseball/players/interests';
import type { CivicDirectory } from '#models/world/civic';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { requireSession } from '#server/web/routes/management/auth';

export function registerCivicManagement(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  const path = '/api/manage/world/civic';
  app.post(path, async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeWorldCrud({ kind: 'figure-create', actor: account.username, input: req.body });
  });
  app.get(path, (req): CivicDirectory => {
    requireSession(db, req, true);
    return {
      figures: readCivicFigures(db),
      cities: db
        .prepare('SELECT id,name FROM world_cities ORDER BY name,id')
        .all()
        .map(({ id, name }) => ({
          id: String(id),
          name: String(name),
        })),
      interests: readInterests(db),
    };
  });
  app.get<{ Params: { id: string }; Querystring: { page?: string } }>(
    path + '/:id/visits',
    (req) => {
      requireSession(db, req, true);
      return readCivicVisits(db, req.params.id, Number(req.query.page ?? 1));
    },
  );
  app.put<{ Params: { id: string } }>(path + '/:id', async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeWorldCrud({
      kind: 'figure',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
}
