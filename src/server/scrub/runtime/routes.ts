import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { HostPlayback } from '#server/league/running/host-playback';
import { requireSession } from '#server/routes/management/auth';
import { object } from '#server/management/errors';
import { readScrubSettings } from './repository.ts';
import { scrubOverview } from '#server/scrub/planning/overview';

export function registerScrub(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
  now = Date.now,
) {
  app.get('/api/scrub', async (_req, reply) => {
    await host.scrubReady;
    return reply
      .header('cache-control', 'no-store')
      .send(scrubOverview(db, now(), host.simulationsPaused(), host.scrubFailed()));
  });
  app.get('/api/manage/scrub', async (req) => {
    requireSession(db, req, true);
    await host.scrubReady;
    return { ...readScrubSettings(db), pitchBaselineMs: host.settings().exhibitionPitchMs };
  });
  app.put('/api/manage/scrub', async (req) => {
    requireSession(db, req, true);
    const row = object(req.body);
    await host.writeScrub({
      kind: 'settings',
      now: now(),
      revision: row.revision as number,
      enabled: row.enabled as boolean,
      time: row.time as string,
      pitchMs: row.pitchMs as number | null | undefined,
    });
    return { ...readScrubSettings(db), pitchBaselineMs: host.settings().exhibitionPitchMs };
  });
}
