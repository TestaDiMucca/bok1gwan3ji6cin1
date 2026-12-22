import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { parseStatsQuery } from './query.ts';
import { createStatsReader, readStatsCohort } from './reader.ts';
import { readRecordLeaders } from '#server/baseball/records/store';
import type { RecordResponse, RecordTier } from '#models/records';
import { isLeagueEcosystem } from '#models/league/ecosystem';
import { recordScope } from '#server/baseball/records/scope';

export function registerStats(app: FastifyInstance, db: DatabaseSync) {
  const read = createStatsReader(db);
  app.get<{ Querystring: { tier?: string; phase?: string; ecosystem?: string } }>(
    '/api/stats/records',
    (request, reply) => {
      const { tier = 'sun', phase = 'regular', ecosystem = 'men' } = request.query;
      if (
        !['sun', 'earth', 'moon'].includes(tier) ||
        !isLeagueEcosystem(ecosystem) ||
        (phase !== 'regular' && phase !== 'postseason')
      )
        return reply.code(400).send({ error: 'Choose a league tier and competition.' });
      const ready = db
        .prepare('SELECT ready FROM record_streak_rebuild WHERE singleton=1')
        .get()?.ready;
      const response: RecordResponse = ready
        ? {
            status: 'ready',
            records: readRecordLeaders(db, recordScope(tier as RecordTier, ecosystem), phase),
          }
        : { status: 'preparing' };
      return reply.header('cache-control', 'no-store').send(response);
    },
  );
  app.get<{ Querystring: Record<string, unknown> }>('/api/stats/cohort', (request, reply) =>
    reply
      .header('cache-control', 'no-store')
      .send(readStatsCohort(db, parseStatsQuery(request.query))),
  );
  app.get<{ Querystring: Record<string, unknown> }>('/api/stats', (request, reply) =>
    reply.header('cache-control', 'no-store').send(read(parseStatsQuery(request.query))),
  );
}
