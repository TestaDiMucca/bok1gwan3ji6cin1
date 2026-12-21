import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { requireSession } from '#server/web/routes/management/auth';
import { missing } from '#server/application/management/errors';
import { readCity } from '#server/world/cities/repository';
import { economyYear, readBusinesses } from './businesses.ts';
import { nextSponsorshipOrdinal, readSponsorships, sponsorshipFits } from './sponsorships.ts';

export function registerCityEconomyManagement(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  const root = '/api/manage/world/cities/:id/economy';
  app.post<{ Params: { id: string } }>(root + '/regenerate', async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'business-regenerate',
      actor: account.username,
      id: req.params.id,
      input: null,
    });
  });
  app.get<{ Params: { id: string } }>(root, (req) => {
    requireSession(db, req, true);
    const cityId = req.params.id;
    if (!readCity(db, cityId)) missing('City not found.');
    const clubs = db
      .prepare(`SELECT t.id,t.name FROM teams t WHERE t.city_id=? ORDER BY t.id`)
      .all(cityId)
      .map((team) => {
        const id = String(team.id);
        const ordinal = nextSponsorshipOrdinal(db, id);
        const override = db
          .prepare(
            'SELECT business_id AS businessId,amount FROM club_sponsorship_overrides WHERE team_id=? AND ordinal=?',
          )
          .get(id, ordinal);
        const latest = db
          .prepare('SELECT max(ordinal) AS ordinal FROM club_sponsorships WHERE team_id=?')
          .get(id);
        return {
          id,
          name: String(team.name),
          ordinal,
          override: override ?? null,
          overrideConflict: Boolean(
            override?.businessId &&
            !sponsorshipFits(
              db,
              String(override.businessId),
              cityId,
              Number(override.amount),
              economyYear(Date.now()),
            ),
          ),
          deals: latest?.ordinal == null ? [] : readSponsorships(db, id, Number(latest.ordinal)),
        };
      });
    return {
      businesses: readBusinesses(db, cityId),
      clubs,
      cities: db.prepare('SELECT id,name FROM world_cities ORDER BY name,id').all(),
    };
  });
  app.post<{ Params: { id: string } }>(
    root + '/businesses',
    { bodyLimit: 6_001_024 },
    async (req) => {
      const { account } = requireSession(db, req, true);
      return host.writeEntityCrud({
        kind: 'business',
        actor: account.username,
        id: req.params.id,
        input: req.body,
      });
    },
  );
  app.put<{ Params: { id: string; businessId: string } }>(
    root + '/businesses/:businessId',
    { bodyLimit: 6_001_024 },
    async (req) => {
      const { account } = requireSession(db, req, true);
      return host.writeEntityCrud({
        kind: 'business',
        actor: account.username,
        id: req.params.id,
        businessId: req.params.businessId,
        input: req.body,
      });
    },
  );
  app.put<{ Params: { id: string; teamId: string } }>(root + '/clubs/:teamId', async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'sponsorship',
      actor: account.username,
      id: req.params.id,
      teamId: req.params.teamId,
      input: req.body,
    });
  });
  app.delete<{ Params: { id: string; teamId: string; ordinal: string } }>(
    root + '/clubs/:teamId/:ordinal',
    async (req, reply) => {
      const { account } = requireSession(db, req, true);
      await host.writeEntityCrud({
        kind: 'sponsorship-delete',
        actor: account.username,
        id: req.params.id,
        teamId: req.params.teamId,
        input: { ordinal: req.params.ordinal },
      });
      return reply.code(204).send();
    },
  );
}
