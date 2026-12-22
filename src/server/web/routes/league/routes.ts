import {
  readLeagueWinTimeline,
  readTeamTimeline,
} from '#server/baseball/league/stats/team-timeline';
import {
  readUmpireGame,
  readUmpireProfile,
  readUmpireSeason,
} from '#server/baseball/umpires/public-read';
import { invalid } from '#server/application/management/errors';
import { readHeadlines } from '#server/world/news/headlines';
import { coachProfile } from '#server/baseball/coaching/editor';
import { readHonors } from '#server/baseball/honors/read';
import { readHomeStreakLeaders } from '#server/baseball/league/stats/home-streaks';
import { readScores } from '#server/baseball/league/scores';
import { readLeagueGamePreview } from '#server/baseball/league/game-preview';
import { adminOpposition } from '#server/baseball/league/analysis/admin-opposition';
import { headlinePageSize, type HeadlineScope } from '#models/headline';
import { readTeamDirectory, readTeamFilterOptions } from '#server/baseball/teams/directory';
import { readTeamContext } from '#server/baseball/teams/context';
import { readManagerProfile } from '#server/baseball/league/managers/profile';
import { createBoxSeasonReader } from '#server/baseball/league/stats/box-season-totals';
import { readTeamForm } from '#server/baseball/league/stats/team-form';
import { readTeamPerformance } from '#server/baseball/league/stats/team-performance';
import { readTeamSeasonTotals } from '#server/baseball/league/stats/team-totals';
import { readPlayerCareer } from '#server/baseball/league/stats/career/career-repository';
import { readPlayerGameLog } from '#server/baseball/league/stats/career/game-log';
import {
  divisionStandings,
  readPlayerStats,
  readRecords,
} from '#server/baseball/league/stats/stats-repository';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import {
  readDivisions,
  readLeague,
  readLeagueDirectory,
  readSeason,
  readTeam,
  seasonLabels,
  seasonNumbers,
} from '#server/baseball/league/repository';
import { readGameUpdate, readStoredGame } from '#server/baseball/league/history/game-checkpoints';
import { allStarContext, readAllStarGame } from '#server/baseball/all-star/playback';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import type { GameEvent } from '#models/game-result';
import { adminGameModifiers } from '#server/baseball/simulation/games/admin-modifiers';
import { canViewAdminGameDetails } from '#server/web/routes/management/auth';
import { readTeamModifiers } from '#server/baseball/league/analysis/club-modifiers';
import {
  readSchedulePage,
  readScheduleCalendar,
  readScheduleList,
  readScheduleWindow,
  readSlate,
  scheduledGameContext,
} from '#server/baseball/league/scheduling/schedule-repository';
import { scheduleViews, type GamePhase, type ScheduleView } from '#models/league/league';
import {
  readLeagueBracket,
  readRegularSeasonDecisions,
  readStoredPlayoffs,
} from '#server/baseball/league/scheduling/playoff-repository';
import { rankPlayoffRace } from '#simulation/league/postseason/qualify-playoffs';
import type { LeagueRules } from '#models/league/league';
import { seasonPlayoffFormat } from '#simulation/league/season-format';
import { createLeaderboardReader } from '#server/baseball/league/stats/leaderboard-reader';
import { displayLeagueGame } from '#server/baseball/league/history/game-display';
import {
  parseTransactionCursor,
  readPublicOffseasonProgress,
  readPublicTransactions,
} from '#server/baseball/offseason/public-read';

interface LeagueParams {
  leagueId?: string;
}
interface MemberParams extends LeagueParams {
  id: string;
}
interface SeasonQuery {
  season?: string;
}
interface GameLogQuery extends SeasonQuery {
  phase?: string;
}
interface ScheduleQuery extends SeasonQuery {
  slate?: string;
  page?: string;
  team?: string;
  view?: ScheduleView;
}
interface TransactionQuery extends SeasonQuery {
  cursor?: string;
  limit?: string;
}

function seasonSelector(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) invalid('Choose a valid season.');
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) invalid('Choose a valid season.');
  return number;
}

function headlineScope(scope: string | undefined, leagueId: string | undefined): HeadlineScope {
  if (scope === 'all' || scope === 'league' || scope === 'world') return scope;
  return leagueId ? 'league' : 'world';
}

export function registerLeague(
  app: FastifyInstance,
  database: DatabaseSync,
  failed: (leagueId: string) => boolean = () => false,
  now = Date.now,
  fieldDelayMs: (leagueId: string) => number = () => 2_000,
  worldPaused: () => boolean = () => false,
): void {
  app.get<{ Params: MemberParams }>('/api/umpires/:id', ({ params }, reply) => {
    const umpire = readUmpireProfile(database, params.id);
    if (!umpire) return reply.code(404).send({ error: 'umpire-not-found' });
    return reply.header('cache-control', 'no-store').send(umpire);
  });
  app.get<{ Params: MemberParams }>('/api/coaches/:id', ({ params }, reply) => {
    const coach = coachProfile(database, params.id);
    if (!coach) return reply.code(404).send({ error: 'coach-not-found' });
    return reply.header('cache-control', 'no-store').send(coach);
  });
  app.get('/api/honors', (_req, reply) =>
    reply.header('cache-control', 'no-store').send(readHonors(database)),
  );
  app.get<{ Params: MemberParams }>('/api/honors/players/:id', ({ params }, reply) =>
    reply.header('cache-control', 'no-store').send(readHonors(database, params.id)),
  );
  app.get<{
    Querystring: { league?: string; scope?: string; page?: string; team?: string };
  }>('/api/headlines', ({ query }, reply) => {
    const page = query.page === undefined ? 0 : Number(query.page);
    if (!Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(page * headlinePageSize)) {
      return reply.code(400).send({ error: 'invalid-page' });
    }
    const scope = headlineScope(query.scope, query.league);
    return reply
      .header('cache-control', 'no-store')
      .send(readHeadlines(database, query.league, now(), scope, page, query.team));
  });
  const leaders = createLeaderboardReader(database);
  const boxSeason = createBoxSeasonReader(database);
  app.get<{ Querystring: { ids?: string } }>('/api/games/modifiers', (request, reply) => {
    if (!canViewAdminGameDetails(database, request))
      return reply.code(403).send({ error: 'Admin access required.' });
    const ids = [...new Set((request.query.ids ?? '').split(',').filter(Boolean))];
    if (ids.length > 100 || ids.some((id) => id.length > 200))
      return reply.code(400).send({ error: 'Choose at most 100 games.' });
    const rows = database
      .prepare(
        `SELECT game_id, inputs -> '$.fixture.gameModifier' AS modifier
      FROM league_game_runs WHERE status='live' AND game_id IN (SELECT value FROM json_each(?))
      AND json_type(inputs,'$.fixture.gameModifier')='object'`,
      )
      .all(JSON.stringify(ids));
    return reply
      .header('cache-control', 'no-store')
      .send(
        Object.fromEntries(
          rows.map(({ game_id, modifier }) => [String(game_id), JSON.parse(String(modifier))]),
        ),
      );
  });
  app.get<{ Querystring: { ids?: string } }>('/api/teams/modifiers', (request, reply) => {
    if (!canViewAdminGameDetails(database, request))
      return reply.code(403).send({ error: 'Admin access required.' });
    const ids = [...new Set((request.query.ids ?? '').split(',').filter(Boolean))];
    if (ids.length > 100 || ids.some((id) => id.length > 200))
      return reply.code(400).send({ error: 'Choose at most 100 teams.' });
    return reply
      .header('cache-control', 'no-store')
      .send(Object.fromEntries(ids.map((id) => [id, readTeamModifiers(database, id)])));
  });
  app.get<{ Params: { id: string } }>('/api/teams/:id/modifiers', (request, reply) => {
    if (!canViewAdminGameDetails(database, request))
      return reply.code(403).send({ error: 'Admin access required.' });
    return reply
      .header('cache-control', 'no-store')
      .send(readTeamModifiers(database, request.params.id));
  });
  app.get('/api/teams', (_request, reply) =>
    reply
      .header('cache-control', 'no-store')
      .send(timedRead(app, 'teams', () => readTeamDirectory(database))),
  );
  app.get('/api/teams/options', (_request, reply) =>
    reply.header('cache-control', 'no-store').send(readTeamFilterOptions(database)),
  );
  app.get<{ Params: { id: string }; Querystring: SeasonQuery & { league?: string } }>(
    '/api/teams/:id/context',
    ({ params, query }, reply) => {
      const context = readTeamContext(
        database,
        params.id,
        query.league,
        seasonSelector(query.season),
      );
      return context
        ? reply.header('cache-control', 'no-store').send(context)
        : reply.code(404).send();
    },
  );
  app.get('/api/leagues', (_request, reply) =>
    reply
      .header('cache-control', 'no-store')
      .send(readLeagueDirectory(database, failed, now(), worldPaused())),
  );
  app.get<{ Querystring: { previous?: string } }>('/api/scores', (request, reply) =>
    reply
      .header('cache-control', 'no-store')
      .send(readScores(database, failed, now(), worldPaused(), request.query.previous === '1')),
  );
  app.get('/api/home/streaks', (_request, reply) =>
    reply.header('cache-control', 'no-store').send(readHomeStreakLeaders(database)),
  );
  app.get<{ Params: MemberParams }>('/api/managers/:id', ({ params }, reply) => {
    const manager = timedRead(app, 'manager', () => readManagerProfile(database, params.id));
    if (!manager) return reply.code(404).send({ error: 'manager-not-found' });
    return reply.header('cache-control', 'no-store').send(manager);
  });
  for (const path of ['/api/league', '/api/leagues/:leagueId']) {
    registerLeagueScope(app, database, path, {
      failed,
      now,
      leaders,
      boxSeason,
      fieldDelayMs,
      worldPaused,
    });
  }
}

function registerLeagueScope(
  app: FastifyInstance,
  database: DatabaseSync,
  path: string,
  reads: {
    failed: (leagueId: string) => boolean;
    worldPaused: () => boolean;
    now: () => number;
    leaders: ReturnType<typeof createLeaderboardReader>;
    boxSeason: ReturnType<typeof createBoxSeasonReader>;
    fieldDelayMs: (leagueId: string) => number;
  },
): void {
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery }>(
    `${path}/umpires`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season) return reply.code(404).send({ error: 'season-not-found' });
      return reply.header('cache-control', 'no-store').send(readUmpireSeason(database, season.id));
    },
  );
  app.get<{ Params: MemberParams }>(`${path}/games/:id/umpire`, ({ params }, reply) => {
    if (!scheduledGameContext(database, params.id, params.leagueId ?? 'continental'))
      return reply.code(404).send({ error: 'game-not-found' });
    const card = readUmpireGame(database, params.id);
    if (!card) return reply.code(404).send({ error: 'scorecard-unavailable' });
    return reply.header('cache-control', 'no-store').send(card);
  });
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery & { slates?: string } }>(
    path,
    ({ params, query }, reply) => {
      const league = readLeague(
        database,
        params.leagueId,
        reads.now(),
        seasonSelector(query.season),
        query.slates !== '0',
      );
      if (!league && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      const progress = league?.season.progress;
      const value =
        league &&
        progress &&
        progress.state !== 'complete' &&
        (reads.worldPaused() || reads.failed(league.id))
          ? { ...league, season: { ...league.season, progress: { ...progress, state: 'paused' } } }
          : league;
      return reply.header('cache-control', 'no-store').send(value);
    },
  );
  app.get<{ Params: LeagueParams; Querystring: { details?: string } }>(
    `${path}/seasons`,
    ({ params, query }, reply) =>
      reply
        .header('cache-control', 'no-store')
        .send(
          query.details === '1'
            ? seasonLabels(database, params.leagueId)
            : seasonNumbers(database, params.leagueId),
        ),
  );
  app.get<{ Params: MemberParams; Querystring: SeasonQuery & { schedule?: string } }>(
    `${path}/teams/:id`,
    (request, reply) => {
      const { params, query } = request;
      const team = timedRead(app, 'team', () =>
        readTeam(
          database,
          params.id,
          params.leagueId,
          seasonSelector(query.season),
          Date.now(),
          canViewAdminGameDetails(database, request),
          query.schedule !== '0',
        ),
      );
      if (!team) return reply.code(404).send({ error: 'team-not-found' });
      return reply.header('cache-control', 'no-store').send(team);
    },
  );
  app.get<{ Params: MemberParams; Querystring: { season?: string; phase?: string } }>(
    `${path}/teams/:id/timeline`,
    ({ params, query }, reply) => {
      const number = Number(query.season);
      const phase = query.phase ?? 'regular';
      if (
        !Number.isSafeInteger(number) ||
        number < 1 ||
        (phase !== 'regular' && phase !== 'postseason')
      )
        return reply.code(400).send({ error: 'Choose a season and competition.' });
      const data = readTeamTimeline(
        database,
        params.leagueId ?? 'continental',
        params.id,
        number,
        phase,
      );
      return data ?? reply.code(404).send({ error: 'team-season-not-found' });
    },
  );
  app.get<{ Params: MemberParams }>(`${path}/teams/:id/performance`, ({ params }, reply) => {
    const performance = readTeamPerformance(database, params.id, params.leagueId ?? 'continental');
    if (!performance) return reply.code(404).send({ error: 'team-not-found' });
    return reply.header('cache-control', 'no-store').send(performance);
  });
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery }>(
    `${path}/offseason`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      return reply
        .header('cache-control', 'no-store')
        .send(season ? readPublicOffseasonProgress(database, season.id) : null);
    },
  );
  app.get<{ Params: LeagueParams; Querystring: TransactionQuery }>(
    `${path}/transactions`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      const cursor = parseTransactionCursor(query.cursor);
      const limit = query.limit === undefined ? 25 : Number(query.limit);
      if ((query.cursor && !cursor) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        return reply.code(400).send({ error: 'Choose a valid transaction page.' });
      return reply
        .header('cache-control', 'no-store')
        .send(readPublicTransactions(database, { leagueId: season?.leagueId, cursor, limit }));
    },
  );
  app.get<{ Params: MemberParams; Querystring: TransactionQuery }>(
    `${path}/teams/:id/transactions`,
    ({ params, query }, reply) => {
      const cursor = parseTransactionCursor(query.cursor);
      const limit = query.limit === undefined ? 25 : Number(query.limit);
      const team = database
        .prepare(
          `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
           JOIN leagues l ON l.id=d.league_id WHERE t.id=? AND (? IS NULL OR l.id=?)`,
        )
        .get(params.id, params.leagueId ?? null, params.leagueId ?? null);
      if (!team) return reply.code(404).send({ error: 'team-not-found' });
      if ((query.cursor && !cursor) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        return reply.code(400).send({ error: 'Choose a valid transaction page.' });
      return reply
        .header('cache-control', 'no-store')
        .send(readPublicTransactions(database, { teamId: params.id, cursor, limit }));
    },
  );
  registerSchedule(app, database, path, reads.now);
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery }>(
    `${path}/playoffs`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      return reply
        .header('cache-control', 'no-store')
        .send(
          season
            ? readLeagueBracket(
                database,
                season.id,
                seasonPlayoffFormat(season.preset, JSON.parse(season.rules) as LeagueRules),
              )
            : null,
        );
    },
  );
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery }>(
    `${path}/win-timeline`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season) return reply.code(404).send({ error: 'league-not-found' });
      return reply
        .header('cache-control', 'no-store')
        .send(readLeagueWinTimeline(database, season.id));
    },
  );
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery }>(
    `${path}/standings`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      const divisions = season ? readDivisions(database, season.leagueId, season.id) : [];
      const stored = season ? readStoredPlayoffs(database, season.id)?.seeds : undefined;
      const standings = season
        ? divisionStandings(divisions, readRecords(database, season.id), stored)
        : [];
      if (season && divisions.length === 3 && divisions.every(({ teams }) => teams.length)) {
        const race = rankPlayoffRace(
          divisions,
          readRegularSeasonDecisions(database, season.id, true),
          season.seed,
          (JSON.parse(season.rules) as LeagueRules).playoffSeeding ?? 'percentage',
        );
        const storedByTeam = new Map(stored?.map((entry) => [entry.team.id, entry]));
        const byTeam = new Map(
          race.map((entry) => [entry.team.id, storedByTeam.get(entry.team.id) ?? entry]),
        );
        return reply.header('cache-control', 'no-store').send(
          standings.map((division) => {
            const clubs = division.clubs
              .map((club) => ({
                ...club,
                playoffRace: byTeam.get(club.team.id),
              }))
              .sort((a, b) => (a.playoffRace?.seed ?? 0) - (b.playoffRace?.seed ?? 0));
            const leader = clubs[0];
            return {
              ...division,
              clubs: clubs.map((club) => ({
                ...club,
                gamesBack: (leader.wins - club.wins + club.losses - leader.losses) / 2,
              })),
            };
          }),
        );
      }
      return reply.header('cache-control', 'no-store').send(standings);
    },
  );
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery }>(
    `${path}/leaders`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      const leaders = season ? reads.leaders(season.id) : { ready: true, players: [] };
      return reply
        .header('cache-control', 'no-store')
        .header('x-stats-ready', String(leaders.ready))
        .send(leaders.players);
    },
  );
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery }>(
    `${path}/team-totals`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      return reply
        .header('cache-control', 'no-store')
        .send(season ? readTeamSeasonTotals(database, season.id) : { ready: true, teams: [] });
    },
  );
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery }>(
    `${path}/team-form`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      return reply
        .header('cache-control', 'no-store')
        .send(season ? readTeamForm(database, season.id) : []);
    },
  );
  app.get<{ Params: MemberParams; Querystring: SeasonQuery }>(
    `${path}/players/:id`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      const player = season && readPlayerStats(database, season.id, params.id)[0];
      if (!player) return reply.code(404).send({ error: 'player-not-found' });
      return reply.header('cache-control', 'no-store').send(player);
    },
  );
  app.get<{ Params: MemberParams; Querystring: SeasonQuery }>(
    `${path}/players/:id/career`,
    ({ params, query }, reply) => {
      const player = readPlayerCareer(
        database,
        params.id,
        params.leagueId,
        seasonSelector(query.season),
      );
      if (!player) return reply.code(404).send({ error: 'player-not-found' });
      return reply.header('cache-control', 'no-store').send(player);
    },
  );
  app.get<{ Params: MemberParams; Querystring: GameLogQuery }>(
    `${path}/players/:id/game-log`,
    ({ params, query }, reply) => {
      const phase: GamePhase | undefined =
        query.phase === undefined
          ? 'regular'
          : query.phase === 'regular' || query.phase === 'postseason'
            ? query.phase
            : undefined;
      if (!phase) return reply.code(400).send({ error: 'invalid-phase' });
      const log = readPlayerGameLog(
        database,
        params.id,
        params.leagueId,
        seasonSelector(query.season),
        phase,
      );
      if (!log)
        return reply
          .code(404)
          .send({ error: params.leagueId ? 'league-not-found' : 'player-not-found' });
      return reply.header('cache-control', 'no-store').send(log);
    },
  );
  app.get<{ Params: MemberParams; Querystring: { after?: string } }>(
    `${path}/games/:id`,
    (request, reply) => {
      const { params, query } = request;
      const after = query.after === undefined ? undefined : Number(query.after);
      if (
        after !== undefined &&
        (!Number.isSafeInteger(after) || after < 0 || !/^[0-9]+$/.test(query.after ?? ''))
      ) {
        return reply.code(400).send({ error: 'invalid-cursor' });
      }
      const leagueId = params.leagueId ?? 'continental';
      const starContext = allStarContext(database, params.id, leagueId);
      if (starContext)
        return reply.header('cache-control', 'no-store').send({
          ...readAllStarGame(database, params.id, after),
          ...starContext,
          allStar: true,
          fieldInactiveDelayMs: reads.fieldDelayMs(leagueId),
        });
      const context = scheduledGameContext(database, params.id, leagueId);
      if (!context) return reply.code(404).send({ error: 'game-not-found' });
      const update = readGameUpdate(database, params.id, after, reads.now());
      const view = update
        ? displayGameUpdate(database, params.id, update, reads.boxSeason)
        : { snapshot: null, cursor: 0, events: [] };
      const admin = canViewAdminGameDetails(database, request);
      const preview =
        !update && after === undefined
          ? readLeagueGamePreview(
              database,
              params.id,
              params.leagueId ?? 'continental',
              reads.now(),
              admin,
            )
          : undefined;
      const adminModifiers = admin ? storedAdminModifiers(database, params.id) : undefined;
      return reply.header('cache-control', 'no-store').send({
        ...view,
        ...(adminModifiers && { adminModifiers }),
        ...(preview && { preview }),
        ...context,
        fieldInactiveDelayMs: reads.fieldDelayMs(params.leagueId ?? 'continental'),
      });
    },
  );
}

function storedAdminModifiers(database: DatabaseSync, id: string) {
  const stored = readStoredGame(database, id);
  if (!stored) return undefined;
  try {
    const game = JSON.parse(stored.inputs) as FrozenGame;
    const events = database
      .prepare('SELECT event FROM league_game_events WHERE game_id = ? ORDER BY sequence')
      .all(id) as { event: string }[];
    const modifiers = adminGameModifiers(
      game.fixture,
      events.map(({ event }) => JSON.parse(event) as GameEvent),
    );
    const snapshot =
      stored.status === 'final'
        ? (JSON.parse(stored.snapshot) as Extract<
            import('#models/exhibition').ExhibitionSnapshot,
            { status: 'final' }
          >)
        : undefined;
    return {
      ...modifiers,
      ...(game.fixture.umpire && {
        umpire: {
          frozen: game.fixture.umpire,
          arguments: snapshot?.result.umpireArguments,
        },
      }),
      ...(game.fixture.oppositionReports && {
        opposition: adminOpposition(game.fixture, snapshot?.result),
      }),
    };
  } catch {
    return undefined;
  }
}

function displayGameUpdate(
  database: DatabaseSync,
  id: string,
  update: NonNullable<ReturnType<typeof readGameUpdate>>,
  boxSeason: ReturnType<typeof createBoxSeasonReader>,
) {
  const snapshot = displayLeagueGame(database, id, update.snapshot);
  const totals =
    snapshot.status === 'playing' || snapshot.status === 'final' ? boxSeason(id, snapshot) : {};
  return { ...update, snapshot: { ...snapshot, ...totals } };
}

function registerSchedule(
  app: FastifyInstance,
  database: DatabaseSync,
  path: string,
  now: () => number,
): void {
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery & { team?: string } }>(
    `${path}/schedule/list`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      if (!season?.schedulePublished) return reply.header('cache-control', 'no-store').send(null);
      return reply
        .header('cache-control', 'no-store')
        .send(readScheduleList(database, season.id, query.team, now()));
    },
  );
  app.get<{ Params: LeagueParams; Querystring: SeasonQuery & { team?: string } }>(
    `${path}/schedule/calendar`,
    ({ params, query }, reply) => {
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      if (!season?.schedulePublished) return reply.header('cache-control', 'no-store').send(null);
      return reply
        .header('cache-control', 'no-store')
        .send(readScheduleCalendar(database, season.id, query.team));
    },
  );
  app.get<{ Params: LeagueParams; Querystring: ScheduleQuery }>(
    `${path}/schedule`,
    ({ params, query }, reply) => {
      const page = scheduleNumber(query.page);
      const slate = scheduleNumber(query.slate);
      if (page === null) return reply.code(400).send({ error: 'invalid-page' });
      if (slate === null) return reply.code(400).send({ error: 'invalid-slate' });
      if (query.view !== undefined && !scheduleViews.includes(query.view))
        return reply.code(400).send({ error: 'invalid-view' });
      const season = readSeason(database, params.leagueId, seasonSelector(query.season));
      if (!season && params.leagueId) return reply.code(404).send({ error: 'league-not-found' });
      if (!season?.schedulePublished) return reply.header('cache-control', 'no-store').send(null);
      const schedule = selectSchedule(database, season.id, query, page, slate, now());
      if (!schedule)
        return reply
          .code(404)
          .send({ error: page === undefined ? 'slate-not-found' : 'page-not-found' });
      return reply.header('cache-control', 'no-store').send(schedule);
    },
  );
}

function scheduleNumber(input: string | undefined): number | undefined | null {
  if (input === undefined) return undefined;
  const number = Number(input);
  return typeof input === 'string' &&
    /^[0-9]+$/.test(input) &&
    Number.isSafeInteger(number) &&
    number >= 1
    ? number
    : null;
}

function selectSchedule(
  db: DatabaseSync,
  id: string,
  query: ScheduleQuery,
  page: number | undefined,
  slate: number | undefined,
  now: number,
) {
  if (query.view)
    return readScheduleWindow(
      db,
      id,
      { view: query.view, page: page ?? 1, slate, teamId: query.team },
      now,
    );
  return page === undefined
    ? readSlate(db, id, slate ?? 1, now)
    : readSchedulePage(db, id, page, query.team, now);
}

function timedRead<T>(app: FastifyInstance, label: string, read: () => T): T {
  if (process.env.BASEBALL_TRACE_READS !== '1') return read();
  const start = performance.now();
  try {
    return read();
  } finally {
    app.log.debug(
      { read: label, elapsedMs: Math.round((performance.now() - start) * 100) / 100 },
      'Spectator read',
    );
  }
}
