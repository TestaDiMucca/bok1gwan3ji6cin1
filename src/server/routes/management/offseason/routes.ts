import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { HostPlayback } from '#server/league/running/host-playback';
import { requireSession } from '#server/routes/management/auth';
import { readSeason } from '#server/league/repository';
import { readOffseason, clubPolicy } from '#server/offseason/windows/repository';
import { object, invalid, missing } from '#server/management/errors';
import type { ClubPolicy } from '#data/offseason/market-policy';
import { activity } from '#server/management/accounts';

export function registerOffseason(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  const path = '/api/manage/leagues/:id/offseason';
  app.get<{ Params: { id: string } }>(path, (req) => {
    requireSession(db, req);
    const season = readSeason(db, req.params.id);
    return season ? readOffseason(db, season.id) : null;
  });
  app.put<{ Params: { id: string } }>(path, async (req) => {
    const { account } = requireSession(db, req);
    const row = object(req.body),
      season = readSeason(db, req.params.id);
    if (!season || row.seasonId !== season.id) missing('Offseason not found.');
    if (
      !['pause', 'resume', 'advance'].includes(String(row.action)) ||
      !Number.isSafeInteger(row.revision)
    )
      invalid('Choose a valid offseason action and revision.');
    const action = row.action as 'pause' | 'resume' | 'advance';
    await host.writeOffseason({
      kind: 'control',
      seasonId: season.id,
      revision: Number(row.revision),
      action,
      now: Date.now(),
    });
    activity(db, account.username, `Offseason ${action}`, req.params.id);
    return readOffseason(db, season.id);
  });
  const policy = '/api/manage/teams/:id/offseason-policy';
  app.get<{ Params: { id: string } }>(policy, (req) => {
    requireSession(db, req);
    if (!db.prepare('SELECT 1 FROM teams WHERE id=?').get(req.params.id))
      missing('Club not found.');
    return clubPolicy(db, req.params.id);
  });
  app.put<{ Params: { id: string } }>(policy, async (req) => {
    const { account } = requireSession(db, req),
      row = object(req.body);
    if (!Number.isSafeInteger(row.revision)) invalid('Choose a valid policy revision.');
    await host.writeOffseason({
      kind: 'policy',
      teamId: req.params.id,
      revision: Number(row.revision),
      policy: object(row.policy) as unknown as ClubPolicy,
    });
    activity(db, account.username, 'Updated club market policy', req.params.id);
    return clubPolicy(db, req.params.id);
  });
}
