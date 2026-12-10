import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { parseStatsQuery } from './query.ts';
import { createStatsReader } from './reader.ts';

export function registerStats(app: FastifyInstance, db: DatabaseSync) {
  const read = createStatsReader(db);
  app.get<{ Querystring: Record<string, unknown> }>('/api/stats', (request, reply) =>
    reply.header('cache-control', 'no-store').send(read(parseStatsQuery(request.query))),
  );
}
