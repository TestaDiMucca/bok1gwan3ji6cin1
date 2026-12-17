import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { ArtworkKind } from '#models/artwork';
import { artworkFileLimit } from '#models/artwork';
import { activity } from '#server/management/accounts';
import {
  cleanupArtwork,
  recentArtwork,
  saveUploadSettings,
  stageArtwork,
} from '#server/management/artwork/artwork';
import { parseArtwork } from '#server/management/artwork/svg-artwork';
import { requireSession } from './auth.ts';
import { retryBackgroundJob } from '#server/background/retry';
import { isSqliteBusy } from '#server/storage/sqlite-errors';

export function registerArtworkManagement(app: FastifyInstance, db: DatabaseSync) {
  app.get<{ Querystring: { kind?: string } }>('/api/manage/uploads', (req) => {
    requireSession(db, req);
    return recentArtwork(db, req.query.kind);
  });
  app.post('/api/manage/uploads', { bodyLimit: artworkFileLimit * 6 + 1024 }, (req, reply) => {
    requireSession(db, req);
    return reply.code(201).send(stageArtwork(db, req.body));
  });
  app.put('/api/manage/admin/uploads', (req) => {
    const { account } = requireSession(db, req, true);
    const saved = saveUploadSettings(db, req.body);
    activity(db, account.username, 'Updated upload settings', 'World');
    return saved;
  });
}

export function registerArtwork(app: FastifyInstance, db: DatabaseSync, busy: () => boolean) {
  app.get<{
    Params: { id: string };
    Querystring: { primary?: string; secondary?: string; cap?: string; jersey?: string };
  }>('/api/artwork/:id', ({ params, query }, reply) => {
    const row = db.prepare('SELECT svg,kind FROM artwork WHERE id=?').get(params.id);
    if (!row) return reply.code(404).send();
    const color = (value: unknown) =>
      typeof value === 'string' && /^[0-9a-f]{6}$/i.test(value) ? `#${value}` : undefined;
    const { svg } = parseArtwork(String(row.svg), row.kind as ArtworkKind, {
      primary: color(query.primary),
      secondary: color(query.secondary),
      jerseyPrimary: color(query.jersey),
      hideCap: query.cap === 'off',
      contrastBill: query.cap === 'contrast',
    });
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
