import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { registerExhibition } from '#server/routes/exhibition/routes';

interface AppOptions {
  webRoot?: string;
  logger?: FastifyServerOptions['logger'];
  exhibitionPitchMs?: number;
}

export function buildApp({ webRoot, logger = false, exhibitionPitchMs = 1_500 }: AppOptions = {}) {
  const app = Fastify({ logger });
  app.get('/api/health', () => ({ status: 'ok' }));
  registerExhibition(app, exhibitionPitchMs);

  if (webRoot) {
    app.register(fastifyStatic, { root: webRoot, index: false });
    app.get('/', (_request, reply) => reply.redirect('/exhibition'));
    app.get('/exhibition', (_request, reply) => {
      return reply.sendFile('index.html', { cacheControl: false });
    });
  }

  return app;
}
