import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { activity } from '#server/management/accounts';
import { previewBulkPlayers, saveBulkPlayers } from '#server/management/players/bulk-player-draft';
import {
  backfillPlayerDefaults,
  draftPlayer,
  listPlayers,
  saveUnsignedPlayer,
  rerollUnsignedPlayer,
  rerollUnsignedPlayerAbilities,
  retireUnsignedPlayer,
  unsignedPlayer,
} from '#server/management/players/player-directory';
import { readWorld } from '#server/management/world/world';
import { directoryPositions } from '#models/management';
import { requireSession } from './auth.ts';

type PlayerParams = { id: string };

export function registerPlayerDirectory(app: FastifyInstance, db: DatabaseSync) {
  const path = '/api/manage/players';
  app.get<{
    Querystring: {
      search?: string;
      page?: string;
      position?: string | string[];
      unsigned?: string;
      team?: string;
    };
  }>(path, (req) => {
    requireSession(db, req);
    const search = String(req.query.search ?? '')
      .trim()
      .slice(0, 120);
    const page = Number(req.query.page);
    const requested = [req.query.position ?? []].flat();
    const positions = directoryPositions.filter((position) => requested.includes(position));
    const team = String(req.query.team ?? '');
    const result = listPlayers(
      db,
      search,
      Number.isSafeInteger(page) && page > 1 ? Math.min(page - 1, 2000) * 50 : 0,
      positions,
      req.query.unsigned === '1' || team === 'unsigned',
      team.startsWith('team:') ? team.slice(5) : '',
    );
    return {
      ...result,
      teams: db
        .prepare(
          `SELECT t.id,t.name,l.name AS league FROM teams t
        JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
        ORDER BY l.name COLLATE NOCASE,t.name COLLATE NOCASE,t.id`,
        )
        .all(),
    };
  });
  app.post(path, (req, reply) => {
    const { account } = requireSession(db, req);
    const player = draftPlayer(db, req.body);
    activity(db, account.username, 'Drafted unsigned player', player.id);
    return reply.code(201).send(player);
  });
  app.get<{ Querystring: { count?: string } }>(`${path}/bulk`, (req, reply) => {
    requireSession(db, req);
    return reply.header('cache-control', 'no-store').send(previewBulkPlayers(db, req.query.count));
  });
  app.post(`${path}/bulk`, (req, reply) => {
    const { account } = requireSession(db, req);
    return reply.code(201).send(saveBulkPlayers(db, req.body, account.username));
  });
  app.post(`${path}/defaults`, (req) => {
    const { account } = requireSession(db, req);
    const updated = backfillPlayerDefaults(db);
    activity(db, account.username, 'Filled blank player fields', String(updated));
    return { updated };
  });
  app.get<{ Params: PlayerParams }>(`${path}/:id`, (req) => {
    requireSession(db, req);
    const player = unsignedPlayer(db, req.params.id);
    return { player, cities: readWorld(db).cities };
  });
  app.post<{ Params: PlayerParams }>(`${path}/:id/reroll`, (req) => {
    const { account } = requireSession(db, req);
    const player = rerollUnsignedPlayer(db, req.params.id, req.body);
    activity(db, account.username, 'Re-rolled player', player.id);
    return player;
  });
  app.post<{ Params: PlayerParams }>(`${path}/:id/retire`, (req) => {
    const { account } = requireSession(db, req);
    retireUnsignedPlayer(db, req.params.id, req.body);
    activity(db, account.username, 'Retired player', req.params.id);
    return { retirementPending: false };
  });
  app.post<{ Params: PlayerParams }>(`${path}/:id/reroll-abilities`, (req) => {
    const { account } = requireSession(db, req);
    const player = rerollUnsignedPlayerAbilities(db, req.params.id, req.body);
    activity(db, account.username, 'Re-rolled player abilities', player.id);
    return player;
  });
  app.put<{ Params: PlayerParams }>(`${path}/:id`, (req) => {
    const { account } = requireSession(db, req);
    const player = saveUnsignedPlayer(db, req.params.id, req.body);
    activity(db, account.username, 'Updated unsigned player', player.id);
    return player;
  });
}
