import type { FastifyInstance } from 'fastify';
import { createExhibitionSession } from '#server/exhibition/session';

export function registerExhibition(app: FastifyInstance, pitchMs: number) {
  const session = createExhibitionSession(pitchMs, (error) => app.log.error(error));
  app.addHook('onClose', (_instance, done) => {
    session.close();
    done();
  });

  app.get<{ Querystring: { after?: number } }>('/api/exhibition', {
    schema: { querystring: { type: 'object', properties: { after: { type: 'integer', minimum: 0 } } } },
  }, (request, reply) => {
    return reply.header('Cache-Control', 'no-store').send(session.read(request.query.after));
  });

  app.post('/api/exhibition/start', (_request, reply) => {
    return reply.header('Cache-Control', 'no-store').send(session.start());
  });
}
