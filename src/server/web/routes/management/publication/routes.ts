import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { requireSession } from '#server/web/routes/management/auth';
import { publicationOptions } from '#server/application/management/publication/options';
import { newPublicationId, readPublication } from '#server/application/management/publication/requests';
import { object, invalid, conflict } from '#server/application/management/errors';
import { acquireWorldLease } from '#server/infrastructure/storage/world/world-lease';
import { previewSelectedPublication } from '#server/application/management/publication/preview';

export function registerPublicationRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  const path = '/api/manage/leagues/:id';
  app.get<{ Params: { id: string }; Querystring: { period?: string } }>(
    `${path}/publication/preview`,
    (req) => {
      requireSession(db, req);
      const period = req.query.period ?? null;
      if (period !== null && period !== 'current' && period !== 'next')
        invalid('Choose a calendar period.');
      return previewSelectedPublication(db, req.params.id, host.now(), period);
    },
  );
  app.get<{ Params: { id: string } }>(`${path}/publication`, (req) => {
    requireSession(db, req);
    return publicationOptions(db, req.params.id, host.now());
  });
  app.post<{ Params: { id: string } }>(`${path}/schedule`, async (req, reply) => {
    const { account } = requireSession(db, req),
      row = object(req.body);
    if (!Number.isSafeInteger(row.revision) || !['current', 'next'].includes(String(row.period)))
      invalid('Choose a calendar period and current draft revision.');
    if (typeof row.previewKey !== 'string') invalid('Review a calendar preview before scheduling.');
    if (
      row.partnerRevision !== null &&
      row.partnerRevision !== undefined &&
      !Number.isSafeInteger(row.partnerRevision)
    )
      invalid('Choose a current partner revision.');
    await host.writePublication({
      kind: 'request',
      id: newPublicationId(),
      leagueId: req.params.id,
      revision: Number(row.revision),
      partnerRevision: row.partnerRevision == null ? null : Number(row.partnerRevision),
      period: row.period as 'current' | 'next',
      previewKey: row.previewKey,
      actor: account.username,
      now: host.now(),
    });
    await host.writeActivity(account.username, 'Queued season', req.params.id);
    app.log.debug(
      { operation: 'season-publication', event: 'queued', leagueId: req.params.id },
      'Season publication queued.',
    );
    return reply.code(202).send(readPublication(db, req.params.id));
  });
  app.delete<{ Params: { id: string } }>(`${path}/publication`, async (req) => {
    const { account } = requireSession(db, req),
      row = object(req.body);
    if (readPublication(db, req.params.id)?.id !== row.id || !Number.isSafeInteger(row.revision))
      conflict();
    await host.writePublication({
      kind: 'cancel',
      id: String(row.id),
      revision: Number(row.revision),
    });
    await host.writeActivity(account.username, 'Cancelled queued season', req.params.id);
    app.log.debug(
      { operation: 'season-publication', event: 'cancelled', leagueId: req.params.id },
      'Season publication cancelled.',
    );
    return publicationOptions(db, req.params.id, host.now());
  });
  app.post<{ Params: { id: string } }>(`${path}/retract`, (req) => {
    const { account } = requireSession(db, req),
      row = object(req.body);
    if (typeof row.seasonId !== 'string') invalid('Choose an unstarted season.');
    return host.exclusive(async () => {
      using lease = host.directory ? acquireWorldLease(host.directory, 'publication') : undefined;
      void lease;
      await host.writePublication({
        kind: 'retract',
        leagueId: req.params.id,
        seasonId: String(row.seasonId),
        now: host.now(),
      });
      await host.writeActivity(account.username, 'Retracted scheduled season', req.params.id);
      app.log.debug(
        {
          operation: 'season-publication',
          event: 'retracted',
          leagueId: req.params.id,
          seasonId: String(row.seasonId),
        },
        'Scheduled season retracted.',
      );
      return publicationOptions(db, req.params.id, host.now());
    }, true);
  });
}
