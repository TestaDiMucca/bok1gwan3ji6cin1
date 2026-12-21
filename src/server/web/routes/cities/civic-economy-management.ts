import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { civicDay } from '#server/world/civic/calendar';
import { readCityEventPage } from '#server/world/civic-economy/events';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { readCityTicketReceipts } from '#server/baseball/offseason/finance/ticket-receipts';
import { requireSession } from '#server/web/routes/management/auth';
import type { CityEventManagement } from '#models/world/civic-economy';
import { missing } from '#server/application/management/errors';

export function registerCivicEconomyManagement(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  const path = '/api/manage/world/cities/:city/events';
  app.get<{ Params: { city: string }; Querystring: { page?: string } }>(
    path,
    (request): CityEventManagement => {
      requireSession(db, request, true);
      const { city } = request.params;
      if (!db.prepare('SELECT 1 FROM world_cities WHERE id=?').get(city))
        missing('City not found.');
      return {
        ...readCityEventPage(db, city, civicDay(Date.now()), Number(request.query.page ?? 1)),
        receipts: readCityTicketReceipts(db, city),
      };
    },
  );
  app.post<{ Params: { city: string } }>(path, async (request) => {
    const { account } = requireSession(db, request, true);
    return host.writeWorldCrud({
      kind: 'event-create',
      actor: account.username,
      city: request.params.city,
      input: request.body,
    });
  });
  app.put<{ Params: { city: string; event: string } }>(path + '/:event/cancel', async (request) => {
    const { account } = requireSession(db, request, true);
    return host.writeWorldCrud({
      kind: 'event-cancel',
      actor: account.username,
      city: request.params.city,
      id: request.params.event,
    });
  });
}
