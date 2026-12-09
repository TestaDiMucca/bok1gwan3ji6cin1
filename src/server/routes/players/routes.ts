import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { readPlayerCard, readPlayerDirectory, readWorldPlayer } from '#server/players/directory';

export function registerPlayers(app: FastifyInstance, db: DatabaseSync) {
  app.get<{ Querystring: { letter?: string; page?: string } }>('/api/players', (request, reply) => {
    const letter = request.query.letter ?? 'A';
    const page = Number(request.query.page ?? 1);
    if (
      !/^(?:[A-Z#]|all)$/.test(letter) ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100000
    )
      return reply.code(400).send({ error: 'Choose a surname letter and valid page.' });
    return readPlayerDirectory(db, letter, page);
  });
  app.get<{ Params: { id: string } }>('/api/players/:id/card', (request, reply) => {
    const player = readPlayerCard(db, request.params.id);
    return player ?? reply.code(404).send({ error: 'Player not found.' });
  });
  app.get<{ Params: { id: string } }>('/api/players/:id', (request, reply) => {
    const player = readWorldPlayer(db, request.params.id);
    return player ?? reply.code(404).send({ error: 'Player not found.' });
  });
}
