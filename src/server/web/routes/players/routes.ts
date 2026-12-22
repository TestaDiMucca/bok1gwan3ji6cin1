import { readPlayerVisualStats } from '#server/baseball/statistics/public/visual-stats';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import {
  readPlayerCard,
  readPlayerDirectory,
  readWorldPlayer,
} from '#server/baseball/players/directory';
import { readPublicPlayerContracts } from '#server/baseball/offseason/public-read';
import { playerDirectoryPositions, playerGenders } from '#models/player-directory';
import { leagueClasses } from '#models/league/classification';
import { awardGroups, awardHistory, awardRecipientExists } from '#server/baseball/awards/history';
import { awardCategories, type AwardCategory } from '#models/awards';
import { canViewAdminGameDetails } from '#server/web/routes/management/auth';
import {
  readPlayerModifierList,
  readPlayerModifiers,
} from '#server/baseball/league/analysis/player-modifiers';
import { readPlayerTime } from '#server/baseball/players/time/admin';
import { readTacticList } from '#server/baseball/discipline/tendencies';

type DirectoryQuery = {
  gender?: string;
  letter?: string;
  page?: string;
  unsigned?: string;
  position?: string;
  tier?: string;
  league?: string;
  team?: string;
};

export function registerPlayers(app: FastifyInstance, db: DatabaseSync) {
  app.get<{ Querystring: { ids?: string } }>('/api/players/discipline', (request, reply) => {
    if (!canViewAdminGameDetails(db, request))
      return reply.code(403).send({ error: 'Admin access required.' });
    const ids = [...new Set((request.query.ids ?? '').split(',').filter(Boolean))];
    if (ids.length > 100 || ids.some((id) => id.length > 200))
      return reply.code(400).send({ error: 'Choose at most 100 players.' });
    return reply.header('cache-control', 'no-store').send(readTacticList(db, ids));
  });
  app.get<{ Querystring: { ids?: string } }>('/api/players/modifiers', (request, reply) => {
    if (!canViewAdminGameDetails(db, request))
      return reply.code(403).send({ error: 'Admin access required.' });
    const ids = [...new Set((request.query.ids ?? '').split(',').filter(Boolean))];
    if (ids.length > 100 || ids.some((id) => id.length > 200))
      return reply.code(400).send({ error: 'Choose at most 100 players.' });
    return reply.header('cache-control', 'no-store').send(readPlayerModifierList(db, ids));
  });
  app.get<{ Querystring: { ids?: string } }>('/api/awards/players', (request, reply) => {
    const ids = (request.query.ids ?? '').split(',').filter(Boolean);
    if (ids.length > 100 || ids.some((id) => id.length > 200))
      return reply.code(400).send({ error: 'Choose at most 100 player IDs.' });
    return awardGroups(db, 'player', [...new Set(ids)]);
  });
  app.get<{ Params: { type: string; id: string } }>('/api/awards/:type/:id', (request, reply) => {
    const { type, id } = request.params;
    if ((type !== 'player' && type !== 'team') || !awardRecipientExists(db, type, id))
      return reply.code(404).send({ error: 'Recipient not found.' });
    return awardGroups(db, type, [id])[id] ?? [];
  });
  app.get<{
    Params: { type: string; id: string };
    Querystring: { category?: string; page?: string };
  }>('/api/awards/:type/:id/history', (request, reply) => {
    const { type, id } = request.params;
    const category = request.query.category as AwardCategory;
    const page = Number(request.query.page ?? 1);
    if (
      (type !== 'player' && type !== 'team') ||
      !awardCategories.includes(category) ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100000
    )
      return reply.code(400).send({ error: 'Choose a valid award and page.' });
    return (
      awardHistory(db, type, id, category, page) ??
      reply.code(404).send({ error: 'Recipient not found.' })
    );
  });
  app.get<{ Querystring: DirectoryQuery }>('/api/players', (request, reply) => {
    const letter = request.query.letter ?? 'all';
    const page = Number(request.query.page ?? 1);
    const position = playerDirectoryPositions.find((value) => value === request.query.position);
    const gender = playerGenders.find((value) => value === request.query.gender);
    const tier = leagueClasses.find((value) => value === request.query.tier);
    if (
      !/^(?:[A-Z#]|all)$/.test(letter) ||
      (request.query.unsigned !== undefined && request.query.unsigned !== '1') ||
      (request.query.position !== undefined && !position) ||
      (request.query.gender !== undefined && !gender) ||
      (request.query.tier !== undefined && !tier) ||
      [request.query.league, request.query.team].some(
        (id) => id !== undefined && (typeof id !== 'string' || !id || id.length > 200),
      ) ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100000
    )
      return reply.code(400).send({ error: 'Choose valid player filters and page.' });
    return readPlayerDirectory(db, letter, page, request.query.unsigned === '1', {
      gender,
      position,
      tier,
      league: request.query.league,
      team: request.query.team,
    });
  });
  app.get<{ Params: { id: string } }>('/api/players/:id/card', (request, reply) => {
    const player = readPlayerCard(db, request.params.id);
    return player ?? reply.code(404).send({ error: 'Player not found.' });
  });
  app.get<{ Params: { id: string } }>('/api/players/:id/modifiers', (request, reply) => {
    if (!canViewAdminGameDetails(db, request))
      return reply.code(403).send({ error: 'Admin access required.' });
    if (!readPlayerCard(db, request.params.id))
      return reply.code(404).send({ error: 'Player not found.' });
    return reply
      .header('cache-control', 'no-store')
      .send(readPlayerModifiers(db, request.params.id));
  });
  app.get<{ Params: { id: string } }>('/api/players/:id/time', (request, reply) => {
    if (!canViewAdminGameDetails(db, request))
      return reply.code(403).send({ error: 'Admin access required.' });
    if (!readPlayerCard(db, request.params.id))
      return reply.code(404).send({ error: 'Player not found.' });
    return reply.header('cache-control', 'no-store').send(readPlayerTime(db, request.params.id));
  });
  app.get<{ Params: { id: string } }>('/api/players/:id', (request, reply) => {
    const player = readWorldPlayer(db, request.params.id);
    return player ?? reply.code(404).send({ error: 'Player not found.' });
  });
  app.get<{ Params: { id: string } }>('/api/players/:id/visual-stats', (request, reply) => {
    const result = readPlayerVisualStats(db, request.params.id);
    return result ?? reply.code(404).send({ error: 'Player not found.' });
  });
  app.get<{ Params: { id: string } }>('/api/players/:id/contracts', (request, reply) => {
    const contracts = readPublicPlayerContracts(db, request.params.id);
    return contracts ?? reply.code(404).send({ error: 'Player not found.' });
  });
}
