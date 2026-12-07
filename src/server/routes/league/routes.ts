import { divisionStandings, readPlayerStats, readRecords } from '#server/league/stats-repository';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { readDivisions, readLeague, readLeagueDirectory, readSeason, readTeam } from '#server/league/repository';
import { readGameUpdate } from '#server/league/game-checkpoints';
import { readSchedulePage, readScheduleWindow, readSlate, scheduledGamePhase } from '#server/league/schedule-repository';
import { scheduleViews, type ScheduleView } from '#models/league';
import { readLeagueBracket, readStoredPlayoffs } from '#server/league/playoff-repository';
import { seasonFormat } from '#simulation/league/season-format';
import { createLeaderboardReader } from '#server/league/leaderboard-reader';
import { displaySnapshotNames } from '#server/players/display-name';

interface LeagueParams { leagueId?: string }
interface MemberParams extends LeagueParams { id: string }
interface ScheduleQuery { slate?: string; page?: string; team?: string; view?: ScheduleView }

export function registerLeague(app: FastifyInstance, database: DatabaseSync, failed: (leagueId: string) => boolean = () => false, now = Date.now): void {
  const leaders = createLeaderboardReader(database);
  app.get('/api/leagues', (_request, reply) => reply.header('cache-control', 'no-store').send(readLeagueDirectory(database, failed, now())));
  for (const path of ['/api/league', '/api/leagues/:leagueId']) {
    registerLeagueScope(app, database, path, { failed, now, leaders });
  }
}

function registerLeagueScope(app: FastifyInstance, database: DatabaseSync, path: string, reads: {
  failed: (leagueId: string) => boolean; now: () => number; leaders: ReturnType<typeof createLeaderboardReader>;
}): void {
  app.get<{ Params: LeagueParams }>(path, ({ params }, reply) => {
    const league = readLeague(database, params.leagueId, reads.now());
    if (!league && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
    const progress = league?.season.progress;
    const value = league && progress && reads.failed(league.id)
      ? { ...league, season: { ...league.season, progress: { ...progress, state: 'paused' } } } : league;
    return reply.header('cache-control', 'no-store').send(value);
  });
  app.get<{ Params: MemberParams }>(`${path}/teams/:id`, ({ params }, reply) => {
    const team = readTeam(database, params.id, params.leagueId);
    if (!team) return reply.code(404).send({ error: 'team-not-found' });
    return reply.header('cache-control', 'no-store').send(team);
  });
  registerSchedule(app, database, path, reads.now);
  app.get<{ Params: LeagueParams }>(`${path}/playoffs`, ({ params }, reply) => {
    const season = readSeason(database, params.leagueId);
    if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
    return reply.header('cache-control', 'no-store').send(season ? readLeagueBracket(database, season.id, seasonFormat(season.preset)) : null);
  });
  app.get<{ Params: LeagueParams }>(`${path}/standings`, ({ params }, reply) => {
    const season = readSeason(database, params.leagueId);
    if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
    const standings = season ? divisionStandings(readDivisions(database, season.leagueId), readRecords(database, season.id),
      readStoredPlayoffs(database, season.id)?.seeds) : [];
    return reply.header('cache-control', 'no-store').send(standings);
  });
  app.get<{ Params: LeagueParams }>(`${path}/leaders`, ({ params }, reply) => {
    const season = readSeason(database, params.leagueId);
    if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
    return reply.header('cache-control', 'no-store').send(season ? reads.leaders(season.id) : []);
  });
  app.get<{ Params: MemberParams }>(`${path}/players/:id`, ({ params }, reply) => {
    const season = readSeason(database, params.leagueId);
    const player = season && readPlayerStats(database, season.id, params.id)[0];
    if (!player) return reply.code(404).send({ error: 'player-not-found' });
    return reply.header('cache-control', 'no-store').send(player);
  });
  app.get<{ Params: MemberParams; Querystring: { after?: string } }>(`${path}/games/:id`, ({ params, query }, reply) => {
    const after = query.after === undefined ? undefined : Number(query.after);
    if (after !== undefined && (!Number.isSafeInteger(after) || after < 0 || !/^[0-9]+$/.test(query.after ?? ''))) {
      return reply.code(400).send({ error: 'invalid-cursor' });
    }
    const phase = scheduledGamePhase(database, params.id, params.leagueId ?? 'continental');
    if (!phase) return reply.code(404).send({ error: 'game-not-found' });
    const update = readGameUpdate(database, params.id, after);
    const view = update ? { ...update, snapshot: displaySnapshotNames(update.snapshot) } : { snapshot: null, cursor: 0, events: [] };
    return reply.header('cache-control', 'no-store').send({ ...view, phase });
  });
}

function registerSchedule(app: FastifyInstance, database: DatabaseSync, path: string, now: () => number): void {
  app.get<{ Params: LeagueParams; Querystring: ScheduleQuery }>(`${path}/schedule`, ({ params, query }, reply) => {
    const page = scheduleNumber(query.page);
    const slate = scheduleNumber(query.slate);
    if (page === null) return reply.code(400).send({ error: 'invalid-page' });
    if (slate === null) return reply.code(400).send({ error: 'invalid-slate' });
    if (query.view !== undefined && !scheduleViews.includes(query.view)) return reply.code(400).send({ error: 'invalid-view' });
    const season = readSeason(database, params.leagueId);
    if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
    if (!season?.schedulePublished) return reply.header('cache-control', 'no-store').send(null);
    const schedule = query.view ? readScheduleWindow(database, season.id, { view: query.view, page: page ?? 1, slate, teamId: query.team }, now())
      : page === undefined ? readSlate(database, season.id, slate ?? 1, now()) : readSchedulePage(database, season.id, page, query.team, now());
    if (!schedule) return reply.code(404).send({ error: page === undefined ? 'slate-not-found' : 'page-not-found' });
    return reply.header('cache-control', 'no-store').send(schedule);
  });
}

function scheduleNumber(input: string | undefined): number | undefined | null {
  if (input === undefined) return undefined;
  const number = Number(input);
  return typeof input === 'string' && /^[0-9]+$/.test(input) && Number.isSafeInteger(number) && number >= 1 ? number : null;
}
