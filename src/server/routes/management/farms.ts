import {
  replaceAutomaticFarmWithAffiliate,
  removeExplicitFarmAffiliate,
} from '#server/farms/provisioning/default-farms';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { HostPlayback } from '#server/league/running/host-playback';
import { activity } from '#server/management/accounts';
import { conflict, invalid, object } from '#server/management/errors';
import { readFarmSettings } from '#server/farms/daily/repository';
import { readTeamFarms, overrideFarmSwap } from '#server/farms/management';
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
    activity(db, account.username, 'Updated farm schedule', String(body.dailyTime));
    return readFarmSettings(db);
  });
  app.post('/api/manage/farms/affiliation', (req) => {
    const { account } = requireSession(db, req, true);
    const body = object(req.body);
    if (
      typeof body.parentId !== 'string' ||
      !Number.isSafeInteger(body.revision) ||
      (body.affiliateId !== null && typeof body.affiliateId !== 'string')
    )
      invalid('Choose valid farm clubs and refresh their revisions.');
    if (body.affiliateId === null)
      removeExplicitFarmAffiliate(db, body.parentId, host.now(), Number(body.revision));
    else
      replaceAutomaticFarmWithAffiliate(
        db,
        body.parentId,
        body.affiliateId as string,
        Number(body.revision),
      );
    activity(db, account.username, 'Changed farm affiliation', body.parentId);
    return readTeamFarms(db, body.parentId);
  });
  app.get<{ Params: { id: string } }>('/api/manage/teams/:id/farms', (req) => {
    requireSession(db, req);
    return readTeamFarms(db, req.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/manage/teams/:id/farms/move', (req) => {
    const { account } = requireSession(db, req);
    const body = object(req.body);
    if (typeof body.parentPlayerId !== 'string' || typeof body.farmPlayerId !== 'string')
      invalid('Choose both players for the assignment swap.');
    const data = readTeamFarms(db, req.params.id);
    const link = data.links.find(
      ({ parentId, farmId, active }) =>
        active && (parentId === req.params.id || farmId === req.params.id),
    );
    if (!link) conflict('This club has no active farm link.');
    if (typeof body.operationKey !== 'string' || !body.operationKey.trim())
      invalid('A move operation key is required.');
    overrideFarmSwap(db, {
      parentTeamId: link.parentId,
      farmTeamId: link.farmId,
      parentPlayerId: body.parentPlayerId,
      farmPlayerId: body.farmPlayerId,
      operationKey: `farm-override:${account.id}:${body.operationKey}`,
      now: host.now(),
    });
    activity(
      db,
      account.username,
      'Changed farm assignments',
      `${link.parentName} · ${link.farmName}`,
    );
    return readTeamFarms(db, req.params.id);
  });
}
