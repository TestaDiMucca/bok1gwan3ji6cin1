import { isLeagueEcosystem } from '#models/league/ecosystem';
import { playerGenders } from '#models/player-directory';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import {
  listPlayers,
  unsignedPlayer,
} from '#server/application/management/players/player-directory';
import { readCities } from '#server/world/cities/repository';
import { directoryPositions } from '#models/management';
import { requireSession } from './auth.ts';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';

type PlayerParams = { id: string };

export function registerPlayerDirectory(
  app: FastifyInstance,
  db: DatabaseSync,
  host: HostPlayback,
) {
  const path = '/api/manage/players';
  app.get<{
    Querystring: {
      search?: string;
      page?: string;
      position?: string | string[];
      unsigned?: string;
      team?: string;
      ecosystem?: string;
      gender?: string;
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
      isLeagueEcosystem(req.query.ecosystem) ? req.query.ecosystem : undefined,
      playerGenders.find((gender) => gender === req.query.gender),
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
  app.post(path, async (req, reply) => {
    const { account } = requireSession(db, req);
    const player = await host.writeEntityCrud({
      kind: 'unsigned-create',
      actor: account.username,
      id: '',
      input: req.body,
    });
    return reply.code(201).send(player);
  });
  app.get<{ Querystring: { count?: string; gender?: string } }>(
    `${path}/bulk`,
    async (req, reply) => {
      requireSession(db, req);
      return reply
        .header('cache-control', 'no-store')
        .send(
          await host.preview({ kind: 'bulk', count: req.query.count, gender: req.query.gender }),
        );
    },
  );
  app.post(`${path}/bulk`, async (req, reply) => {
    const { account } = requireSession(db, req);
    return reply.code(201).send(
      await host.writeEntityCrud({
        kind: 'bulk',
        actor: account.username,
        id: '',
        input: req.body,
      }),
    );
  });
  app.post(`${path}/defaults`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'player-defaults',
      actor: account.username,
      id: '',
      input: null,
    });
  });
  app.get<{ Params: PlayerParams }>(`${path}/:id`, (req) => {
    requireSession(db, req);
    const player = unsignedPlayer(db, req.params.id);
    return { player, cities: readCities(db) };
  });
  app.post<{ Params: PlayerParams }>(`${path}/:id/reroll`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'unsigned-reroll',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.post<{ Params: PlayerParams }>(`${path}/:id/retire`, async (req) => {
    const { account } = requireSession(db, req);
    await host.writeEntityCrud({
      kind: 'unsigned-retire',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
    return { retirementPending: false };
  });
  app.post<{ Params: PlayerParams }>(`${path}/:id/reroll-abilities`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'unsigned-abilities',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.put<{ Params: PlayerParams }>(`${path}/:id`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'unsigned',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
}
