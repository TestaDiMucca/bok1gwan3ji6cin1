import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { createLeaderboardReader } from '#server/league/stats/leaderboard-reader';
import { readSeason } from '#server/league/repository';
import { activity } from '#server/management/accounts';
import { previewBulkPlayers, saveBulkPlayers } from '#server/management/players/bulk-player-draft';
import {
  backfillPlayerDefaults,
  draftPlayer,
  listPlayers,
  saveUnsignedPlayer,
  rerollUnsignedPlayer,
  unsignedPlayer,
} from '#server/management/players/player-directory';
import { readWorld } from '#server/management/world/world';
import { directoryPositions } from '#models/management';
import type { PlayerSeasonStats } from '#models/league/league-stats';
import { requireSession } from './auth.ts';

type PlayerParams = { id: string };

export function registerPlayerDirectory(app: FastifyInstance, db: DatabaseSync) {
  const path = '/api/manage/players';
  const leaders = createLeaderboardReader(db);
  app.get<{
    Querystring: {
      search?: string;
      page?: string;
      position?: string | string[];
      unsigned?: string;
    };
  }>(path, (req) => {
    requireSession(db, req);
    const search = String(req.query.search ?? '')
      .trim()
      .slice(0, 120);
    const page = Number(req.query.page);
    const requested = [req.query.position ?? []].flat();
    const positions = directoryPositions.filter((position) => requested.includes(position));
    const result = listPlayers(
      db,
      search,
      Number.isSafeInteger(page) && page > 1 ? Math.min(page - 1, 2000) * 50 : 0,
      positions,
      req.query.unsigned === '1',
    );
    const stats = new Map<string, PlayerSeasonStats>();
    const leagues = new Set(result.entries.flatMap(({ club }) => (club ? [club.leagueId] : [])));
    for (const league of leagues) {
      const season = readSeason(db, league);
      if (season) leaders(season.id).forEach((player) => stats.set(player.id, player));
    }
    return {
      ...result,
      entries: result.entries.map((entry) => ({ ...entry, stats: stats.get(entry.id) })),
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
  app.put<{ Params: PlayerParams }>(`${path}/:id`, (req) => {
    const { account } = requireSession(db, req);
    const player = saveUnsignedPlayer(db, req.params.id, req.body);
    activity(db, account.username, 'Updated unsigned player', player.id);
    return player;
  });
}
