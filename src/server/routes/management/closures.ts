import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { HostPlayback } from '#server/league/running/host-playback';
import { invalid, object } from '#server/management/errors';
import { readClosure } from '#server/management/closures';
import { requireSession } from './auth.ts';
import { activity } from '#server/management/accounts';

export function registerClosures(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  app.get('/api/manage/closures/past-teams', (req) => {
    requireSession(db, req);
    return db
      .prepare(
        `SELECT t.id,t.name FROM teams t JOIN divisions d ON d.id=t.division_id
      JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary' AND
      (l.archived=1 OR EXISTS(SELECT 1 FROM club_budgets b WHERE b.team_id=t.id AND b.closed_reason IS NOT NULL)
      OR EXISTS(SELECT 1 FROM season_closures c
        WHERE c.target_kind='team' AND c.target_id=t.id AND c.state='committed')) ORDER BY t.name`,
      )
      .all()
      .map(({ id, name }) => ({ id: String(id), name: String(name) }));
  });
  app.post('/api/manage/closures', async (req) => {
    const { account } = requireSession(db, req);
    const row = object(req.body);
    if (
      (row.target !== 'team' && row.target !== 'league') ||
      typeof row.id !== 'string' ||
      !Number.isSafeInteger(row.revision)
    )
      invalid('Choose a club or league and its revision.');
    await host.writeClosure({
      kind: 'schedule',
      target: row.target,
      id: row.id,
      revision: Number(row.revision),
      now: host.now(),
    });
    activity(db, account.username, 'Scheduled season-end closure', row.id);
    return readClosure(db, row.target, row.id);
  });
  app.post('/api/manage/closures/cancel', async (req) => {
    const { account } = requireSession(db, req);
    const row = object(req.body);
    if (typeof row.id !== 'string' || !Number.isSafeInteger(row.revision))
      invalid('Choose a pending closure.');
    await host.writeClosure({ kind: 'cancel', id: row.id, revision: Number(row.revision) });
    activity(db, account.username, 'Cancelled season-end closure', row.id);
    return { ok: true };
  });
}
