import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { LeagueRerollStatus } from '#models/league/reroll';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { conflict, invalid, object } from '#server/application/management/errors';
import { readLeagueReroll } from '#server/application/management/leagues/reroll/state';
import { isUnpublishedReroll } from '#server/application/management/leagues/reroll/scope';
import { runAdminTask } from '#server/infrastructure/workers/admin-runner';
import { acquireWorldLease } from '#server/infrastructure/storage/world/world-lease';
import { requireSession } from './auth.ts';

export function registerLeagueReroll(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  const jobs = new Map<string, LeagueRerollStatus>();
  let running: Promise<void> | undefined;
  const path = '/api/manage/leagues/:id/reroll';

  app.get<{ Params: { id: string } }>(path, (req) => {
    requireSession(db, req);
    const pending = readLeagueReroll(db, req.params.id);
    const own = jobs.get(req.params.id);
    const job =
      own?.state === 'running'
        ? own
        : pending
          ? [...jobs.values()].find(
              (item) => item.state === 'running' && item.resumeId === pending.id,
            )
          : own;
    if (job?.state === 'running') return job;
    if (pending)
      return {
        state: 'interrupted',
        resumeId: pending.id,
        error: pending.error ?? undefined,
      } satisfies LeagueRerollStatus;
    return job ?? ({ state: 'idle' } satisfies LeagueRerollStatus);
  });

  app.post<{ Params: { id: string } }>(path, (req, reply) => {
    const { account } = requireSession(db, req);
    const body = object(req.body);
    if (body.confirmation !== 'REROLL') invalid('Confirm the league re-roll first.');
    if (!Number.isSafeInteger(body.revision) || Number(body.revision) < 0)
      invalid('Reload the league before re-rolling.');
    if (body.resumeId !== undefined && typeof body.resumeId !== 'string')
      invalid('Invalid re-roll.');
    const directory = host.directory;
    if (!directory) conflict('League re-rolls require a persistent world.');
    if (host.busy() || running) conflict('World maintenance is already in progress.');
    const id = req.params.id;
    const unpublished = !body.resumeId && isUnpublishedReroll(db, id, Number(body.revision));
    const status: LeagueRerollStatus = {
      state: 'running',
      stage: unpublished ? 'profiles' : 'stopping',
      resumeId: body.resumeId as string | undefined,
    };
    let resumed = false;
    jobs.set(id, status);
    const work = async () => {
      if (!unpublished) status.stage = 'backup';
      using publication = acquireWorldLease(directory, 'publication');
      const result = await runAdminTask(
        {
          kind: 'reroll',
          directory: publication.directory,
          settings: host.settings(),
          leagueId: id,
          revision: Number(body.revision),
          now: Date.now(),
          resumeId: body.resumeId as string | undefined,
          unpublishedOnly: unpublished,
        },
        (progress) => {
          status.stage = progress.stage;
          status.completed = progress.completed;
          status.resumeId = progress.id;
          if (progress.stage === 'replaying' && !resumed) {
            resumed = true;
            host.resumeLeaguesDuringMaintenance();
          }
        },
      );
      status.backup = result.backup;
      status.stage = 'finishing';
      await host.writeActivity(account.username, 'Re-rolled league', id).catch((error: unknown) => {
        req.log.error({ err: error, leagueId: id }, 'Could not record league re-roll activity.');
      });
      return result;
    };
    running = (unpublished ? work() : host.exclusive(work))
      .then(() => {
        status.state = 'complete';
        status.resumeId = undefined;
      })
      .catch((error: unknown) => {
        status.state = 'failed';
        status.error = error instanceof Error ? error.message : 'The re-roll failed.';
        req.log.error({ err: error, leagueId: id }, 'League re-roll failed.');
      })
      .finally(() => {
        running = undefined;
      });
    return reply.code(202).send({ ...status });
  });

  app.addHook('onClose', async () => {
    await running;
  });
}
