import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { invalid, object } from '#server/application/management/errors';
import { readFarmSettings } from '#server/baseball/farms/daily/repository';
import { readTeamFarms } from '#server/baseball/farms/management';
import { farmsWithHiddenProspects } from '#server/baseball/farms/regenerate-prospects';
import { requireSession } from './auth.ts';

export function registerFarmManagement(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  app.get('/api/manage/farms', (req) => {
    requireSession(db, req, true);
    return {
      clubs: db
        .prepare(
          `SELECT t.id,t.name,t.revision,l.classification FROM teams t JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary' AND l.archived=0 ORDER BY t.name,t.id`,
        )
        .all(),
      settings: readFarmSettings(db),
      days: db
        .prepare(
          `SELECT local_date AS date,status,blocked_reason AS blockedReason
           FROM farm_days ORDER BY local_date DESC LIMIT 14`,
        )
        .all(),
      provisioning: db
        .prepare(
          `SELECT p.parent_team_id AS parentTeamId,parent.name AS parentName,parent.logo_id AS parentLogoId,
             parent.primary_color AS parentPrimaryColor,parent.secondary_color AS parentSecondaryColor,
             p.farm_team_id AS farmTeamId,farm.name AS farmName,p.status,
             p.completed_players AS completedPlayers,p.required_players AS requiredPlayers,
             p.blocked_reason AS blockedReason
           FROM farm_provisioning p JOIN teams parent ON parent.id=p.parent_team_id
           JOIN teams farm ON farm.id=p.farm_team_id ORDER BY parent.name`,
        )
        .all(),
    };
  });
  app.put('/api/manage/farms', async (req) => {
    const { account } = requireSession(db, req, true);
    const body = object(req.body);
    await host.writeFarmDaily({
      kind: 'settings',
      now: host.now(),
      revision: Number(body.revision),
      enabled: body.enabled === true,
      dailyTime: String(body.dailyTime ?? ''),
    });
    await host.writeActivity(account.username, 'Updated farm schedule', String(body.dailyTime));
    return readFarmSettings(db);
  });
  app.post('/api/manage/farms/affiliation', async (req) => {
    const { account } = requireSession(db, req, true);
    const body = object(req.body);
    if (
      typeof body.parentId !== 'string' ||
      !Number.isSafeInteger(body.revision) ||
      (body.affiliateId !== null && typeof body.affiliateId !== 'string')
    )
      invalid('Choose valid farm clubs and refresh their revisions.');
    return host.writeEntityCrud({
      kind: 'farm-affiliation',
      actor: account.username,
      id: body.parentId,
      input: { ...body, now: host.now() },
    });
  });
  app.get<{ Params: { id: string } }>('/api/manage/teams/:id/farms', (req) => {
    requireSession(db, req);
    return readTeamFarms(db, req.params.id);
  });
  app.post('/api/manage/farms/regenerate', async (req) => {
    const { account } = requireSession(db, req, true);
    const farms = farmsWithHiddenProspects(db);
    let updated = 0;
    let failed = 0;
    for (const farm of farms) {
      try {
        const result = await host.writeEntityCrud({
          kind: 'farm-regenerate',
          actor: account.username,
          id: String(farm.parentId),
          input: { farmId: String(farm.farmId) },
        });
        updated += result.updated;
      } catch {
        failed++;
      }
    }
    return { updated, failed };
  });
  app.post<{ Params: { id: string } }>('/api/manage/teams/:id/farms/regenerate', async (req) => {
    const { account } = requireSession(db, req, true);
    const body = object(req.body);
    return host.writeEntityCrud({
      kind: 'farm-regenerate',
      actor: account.username,
      id: req.params.id,
      input: body,
    });
  });
  app.post<{ Params: { id: string } }>('/api/manage/teams/:id/farms/move', async (req) => {
    const { account } = requireSession(db, req);
    const body = object(req.body);
    if (typeof body.parentPlayerId !== 'string' || typeof body.farmPlayerId !== 'string')
      invalid('Choose both players for the assignment swap.');
    if (typeof body.operationKey !== 'string' || !body.operationKey.trim())
      invalid('A move operation key is required.');
    return host.writeEntityCrud({
      kind: 'farm-swap',
      actor: account.username,
      id: req.params.id,
      input: { ...body, accountId: account.id, now: host.now() },
    });
  });
}
