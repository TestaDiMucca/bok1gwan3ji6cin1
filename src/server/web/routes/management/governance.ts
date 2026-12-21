import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { requireSession } from './auth.ts';
import { inTransaction } from '#server/infrastructure/storage/database';
import {
  readGovernance,
  saveGovernance,
  savePresident,
  readPresidents,
} from '#server/baseball/league/governance/profiles';
import { decideProposal } from '#server/baseball/league/governance/decision-store';
import { replaceProposal } from '#server/baseball/league/governance/replacements';
import { object } from '#server/application/management/errors';
import { evaluatePresident } from '#server/baseball/league/governance/proposals';

export function registerGovernance(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  const base = '/api/manage/governance';
  const write = <T>(work: () => T) => host.exclusive(() => inTransaction(db, work));
  app.get(`${base}/presidents`, (req) => {
    requireSession(db, req, true);
    return readPresidents(db);
  });
  app.post(`${base}/presidents`, (req) => {
    requireSession(db, req, true);
    return write(() => ({ id: savePresident(db, req.body) }));
  });
  app.put<{ Params: { id: string } }>(`${base}/presidents/:id`, (req) => {
    requireSession(db, req, true);
    return write(() => ({ id: savePresident(db, req.body, req.params.id) }));
  });
  app.get<{ Params: { id: string } }>(`${base}/leagues/:id`, (req) => {
    requireSession(db, req, true);
    return readGovernance(db, req.params.id);
  });
  app.put<{ Params: { id: string } }>(`${base}/leagues/:id`, (req) => {
    requireSession(db, req, true);
    return write(() => {
      const result = saveGovernance(db, req.params.id, req.body);
      const season = db
        .prepare(
          'SELECT id FROM seasons WHERE league_id=? AND schedule_published=1 ORDER BY number DESC LIMIT 1',
        )
        .get(req.params.id);
      if (season) evaluatePresident(db, req.params.id, String(season.id), host.now());
      return result;
    });
  });
  app.post<{ Params: { id: string } }>(`${base}/decisions/:id`, (req) => {
    const { account } = requireSession(db, req, true);
    return write(() =>
      object(req.body).action === 'replace'
        ? replaceProposal(db, req.params.id, req.body, account.username, host.now())
        : decideProposal(db, req.params.id, req.body, account.username),
    );
  });
}
