import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { artworkFileLimit } from '#models/artwork';
import { cleanupArtwork, recentArtwork } from '#server/application/management/artwork/artwork';
import { renderArtwork, type ArtworkRequest } from '#server/application/management/artwork/render';
import { requireSession } from './auth.ts';
import { retryBackgroundJob } from '#server/infrastructure/background/retry';
import { isSqliteBusy } from '#server/infrastructure/storage/sqlite-errors';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';

export function registerArtworkManagement(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  app.get<{ Querystring: { kind?: string } }>('/api/manage/uploads', (req) => {
    requireSession(db, req);
    return recentArtwork(db, req.query.kind);
  });
  app.post(
    '/api/manage/uploads',
    { bodyLimit: artworkFileLimit * 6 + 1024 },
    async (req, reply) => {
      const { account } = requireSession(db, req);
      return reply.code(201).send(
        await host.writeEntityCrud({
          kind: 'artwork',
          actor: account.username,
          id: '',
          input: req.body,
        }),
      );
    },
  );
  app.put('/api/manage/admin/uploads', async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeEntityCrud({
      kind: 'upload-settings',
      actor: account.username,
      id: '',
      input: req.body,
    });
  });
}

export function registerArtwork(
  app: FastifyInstance,
  db: DatabaseSync,
  busy: () => boolean,
  render?: (request: ArtworkRequest) => Promise<string | null>,
) {
  app.get<{
    Params: { id: string };
    Querystring: { primary?: string; secondary?: string; cap?: string; jersey?: string };
  }>('/api/artwork/:id', async ({ params, query }, reply) => {
    const request = { id: params.id, ...query };
    const svg = render ? await render(request) : renderArtwork(db, request);
    if (svg === null) return reply.code(404).send();
    return reply
      .type('image/svg+xml; charset=utf-8')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'public, max-age=86400')
      .send(svg);
  });

  let cleaning = false;
  async function cleanup() {
    if (busy() || cleaning) return;
    cleaning = true;
    try {
      const result = await retryBackgroundJob(() => cleanupArtwork(db), {
        shouldRetry: isSqliteBusy,
      });
      if (result && (result.flagged || result.removed || result.restored))
        app.log.info({ job: 'artwork-cleanup', ...result }, 'Artwork cleanup completed.');
    } catch (error) {
      app.log.error(error, 'Upload cleanup failed');
    } finally {
      cleaning = false;
    }
  }
  const timer = setInterval(() => void cleanup(), 60_000);
  timer.unref();
  app.addHook('onReady', cleanup);
  app.addHook('onClose', async () => {
    clearInterval(timer);
  });
}
