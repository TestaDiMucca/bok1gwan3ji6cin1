import { registerUmpires } from './umpires.ts';
import { registerLeagueReroll } from './league-reroll.ts';
import { readLeagueReroll } from '#server/application/management/leagues/reroll/state';
import { registerCivicEconomyManagement } from '#server/web/routes/cities/civic-economy-management';
import { registerCivicManagement } from '#server/web/routes/cities/civic-management';
import { registerCityEconomyManagement } from '#server/world/city-economy/management';
import { registerLeagueCreations } from './league-creations.ts';
import { registerOffseason } from '#server/web/routes/management/offseason/routes';
import { registerPublicationRoutes } from '#server/web/routes/management/publication/routes';
import { previewPublication } from '#server/application/management/publication/options';
import { readAllParks, readCityTeams, readParks } from '#server/world/cities/parks/repository';
import { registerManagerManagement } from './managers.ts';
import { registerCoachManagement } from './coaches.ts';
import { registerArtworkManagement } from './artwork.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { HostPlayback } from '#server/baseball/league/running/host-playback';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import { readTeamRoster } from '#server/baseball/league/repository';
import { readSeason } from '#server/baseball/league/repository';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { recentLineupWorkload } from '#server/baseball/league/workload/lineup-workload';
import {
  prepareManagerStrategy,
  resetManagerWorkingPlan,
} from '#server/baseball/league/managers/strategy/repository';
import { readScoutingReport } from '#server/baseball/league/scouting/repository';
import { shuffledManagerPlan } from '#server/baseball/league/managers/strategy/shuffle';
import type { ManagerWorkingPlan } from '#models/league/manager-strategy';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { tuningForNewGame } from '#data/simulation/season-engine';
import {
  managedLeagues,
  managedTeam,
  managedTeams,
} from '#server/application/management/leagues/clubs';
import { managedLeague, readDraft } from '#server/application/management/leagues/drafts';
import { compatibleLeagueDraft } from '#server/application/management/leagues/compatible';
import { ManagementError } from '#errors/custom-errors';
import { isSqliteBusy } from '#server/infrastructure/storage/sqlite-errors';
import { conflict, object } from '#server/application/management/errors';
import { managedPlayer, managedPlayers } from '#server/application/management/players/rosters';
import {
  namePools,
  previewNames,
  readWorldSettings,
  readCity,
} from '#server/application/management/world/world';
import { readCities } from '#server/world/cities/repository';
import { registerPlayerDirectory } from './player-directory.ts';
import { registerEditorAuth, requireSession } from './auth.ts';
import { registerWorldAdministration } from './admin.ts';
import { registerFarmManagement } from './farms.ts';
import { managedTeamIndicators } from '#server/application/management/teams/list-indicators';
import { registerClosures } from './closures.ts';
import { registerPlayerTimeManagement } from './player-time.ts';
import { registerGovernance } from './governance.ts';
import { pairingIssue } from '#server/application/management/leagues/drafts';

type Params = { id: string };
type ParkParams = { id: string; parkId: string };
type PlayerParams = { id: string; player: string };

export function registerManagement(
  app: FastifyInstance,
  db: DatabaseSync,
  directBootstrap: boolean,
  host: HostPlayback,
) {
  app.get('/api/world', async (_req, reply) =>
    reply.header('cache-control', 'no-store').send(await host.readWorldView(false)),
  );
  void app.register(async (scope) => {
    scope.addHook('onRequest', async (req, reply) => {
      reply.header('cache-control', 'no-store');
      if (req.method !== 'GET' && host.busy())
        throw new ManagementError(409, 'World maintenance is in progress. Try again shortly.');
    });
    scope.setErrorHandler((error, req, reply) => {
      if (isSqliteBusy(error))
        return reply.code(503).send({ error: 'The world database is busy. Try again shortly.' });
      if (error instanceof ManagementError)
        return reply.code(error.statusCode).send({ error: error.message, fields: error.fields });
      if (
        error instanceof Error &&
        'statusCode' in error &&
        typeof error.statusCode === 'number' &&
        error.statusCode < 500
      )
        return reply.code(error.statusCode).send({ error: error.message });
      req.log.error(error);
      return reply.code(500).send({ error: 'The change could not be saved.' });
    });
    registerEditorAuth(scope, db, directBootstrap, host);
    registerLeagueCreations(scope, db, host);
    registerWorldAdministration(scope, db, host);
    registerFarmManagement(scope, db, host);
    registerClosures(scope, db, host);
    registerArtworkManagement(scope, db, host);
    registerWorld(scope, db, host);
    registerCityEconomyManagement(scope, db, host);
    registerCivicManagement(scope, db, host);
    registerCivicEconomyManagement(scope, db, host);
    registerLeagues(scope, db, host);
    registerLeagueReroll(scope, db, host);
    registerOffseason(scope, db, host);
    registerPublicationRoutes(scope, db, host);
    registerClubs(scope, db, host);
    registerPlayerDirectory(scope, db, host);
    registerPlayerTimeManagement(scope, db, host);
    registerManagerManagement(scope, db, host);
    registerCoachManagement(scope, db, host);
    registerUmpires(scope, db, host);
    registerGovernance(scope, db, host);
  });
}

function registerWorld(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  const path = '/api/manage/world';
  app.get(path, async (req) => {
    requireSession(db, req, true);
    return host.readWorldView(true);
  });
  app.put(path, async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeWorldCrud({ kind: 'world', actor: account.username, input: req.body });
  });
  app.put<{ Params: Params }>(`${path}/regions/:id`, async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeWorldCrud({
      kind: 'region',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.post(`${path}/regions/reprocess`, async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeWorldCrud({ kind: 'regions-reprocess', actor: account.username });
  });
  app.post(`${path}/regions/merge`, async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeWorldCrud({ kind: 'regions-merge', actor: account.username, input: req.body });
  });
  app.get<{ Querystring: { locale?: string; seed?: string } }>(`${path}/names`, (req) => {
    requireSession(db, req, true);
    return previewNames(
      readWorldSettings(db, true),
      Number(req.query.seed ?? 2000),
      req.query.locale ?? 'en-US',
    );
  });
  app.post(`${path}/names`, (req) => {
    requireSession(db, req, true);
    const body = object(req.body);
    return previewNames(
      { pools: namePools(body.pools) },
      2000,
      typeof body.locale === 'string' ? body.locale : 'en-US',
    );
  });
  app.get<{ Params: Params }>(`${path}/cities/:id`, (req, reply) => {
    requireSession(db, req, true);
    const city = readCity(db, req.params.id);
    if (!city) return reply.code(404).send({ error: 'City not found.' });
    return { city, parks: readParks(db, city.id), teams: readCityTeams(db, city.id) };
  });
  app.post(`${path}/cities`, async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeWorldCrud({ kind: 'city', actor: account.username, input: req.body });
  });
  app.put<{ Params: Params }>(`${path}/cities/:id`, async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeWorldCrud({
      kind: 'city',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.delete<{ Params: Params }>(`${path}/cities/:id`, async (req, reply) => {
    const { account } = requireSession(db, req, true);
    await host.writeWorldCrud({
      kind: 'city-delete',
      actor: account.username,
      id: req.params.id,
      revision: Number(object(req.body).revision),
    });
    return reply.code(204).send();
  });
  app.post<{ Params: Params }>(`${path}/cities/:id/parks`, async (req, reply) => {
    const { account } = requireSession(db, req, true);
    const park = await host.writeWorldCrud({
      kind: 'park-create',
      actor: account.username,
      city: req.params.id,
      input: req.body,
    });
    return reply.code(201).send(park);
  });
  app.put<{ Params: ParkParams }>(`${path}/cities/:id/parks/:parkId`, async (req) => {
    const { account } = requireSession(db, req, true);
    return host.writeWorldCrud({
      kind: 'park',
      actor: account.username,
      city: req.params.id,
      id: req.params.parkId,
      input: req.body,
    });
  });
  app.delete<{ Params: ParkParams }>(`${path}/cities/:id/parks/:parkId`, async (req, reply) => {
    const { account } = requireSession(db, req, true);
    await host.writeWorldCrud({
      kind: 'park-delete',
      actor: account.username,
      city: req.params.id,
      id: req.params.parkId,
      revision: Number(object(req.body).revision),
    });
    return reply.code(204).send();
  });
  app.post<{ Params: ParkParams }>(`${path}/cities/:id/parks/:parkId/teams`, async (req) => {
    const { account } = requireSession(db, req, true);
    const body = object(req.body);
    return host.writeWorldCrud({
      kind: 'park-team',
      actor: account.username,
      city: req.params.id,
      id: req.params.parkId,
      input: { teamId: String(body.teamId ?? ''), revision: Number(body.revision) },
    });
  });
}

function registerLeagues(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  const path = '/api/manage/leagues';
  app.get(path, (req) => {
    requireSession(db, req);
    return managedLeagues(db);
  });
  app.post(path, async (req, reply) => {
    const { account } = requireSession(db, req);
    const league = await host.writeEntityCrud({
      kind: 'league-create',
      actor: account.username,
      id: '',
      input: req.body,
    });
    return reply.code(201).send(league);
  });
  app.get<{ Params: Params }>(`${path}/:id`, (req) => {
    requireSession(db, req);
    const { id } = req.params;
    return {
      league: managedLeague(db, id),
      reroll: readLeagueReroll(db, id),
      draft: readDraft(db, id),
      pairingIssue: pairingIssue(db, id),
      clubs: managedTeams(db, id),
      cities: readCities(db),
      parks: readAllParks(db),
      compatible: compatibleLeagueDraft(db, id),
    };
  });
  app.put<{ Params: Params }>(`${path}/:id`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'league',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.put<{ Params: Params }>(`${path}/:id/playback`, async (req) => {
    const { account } = requireSession(db, req);
    const result = await host.writeEntityCrud({
      kind: 'league-playback',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
    if (result.pauseSeasonId) await host.pause(result.pauseSeasonId);
    return result.league;
  });
  app.delete<{ Params: Params }>(`${path}/:id`, async (req, reply) => {
    const { account } = requireSession(db, req);
    await host.writeEntityCrud({
      kind: 'league-delete',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
    return reply.code(204).send();
  });
  app.put<{ Params: Params }>(`${path}/:id/draft`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'draft',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.post<{ Params: Params }>(`${path}/:id/divisions`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'division',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.get<{ Params: Params }>(`${path}/:id/preview`, (req) => {
    requireSession(db, req);
    const { draft } = readDraft(db, req.params.id);
    return {
      ...previewPublication(db, req.params.id, host.now()),
      partnerRevision: draft.partner ? readDraft(db, draft.partner).revision : null,
    };
  });
  app.post<{ Params: Params }>(`${path}/:id/publish`, async (req, reply) => {
    const { account } = requireSession(db, req);
    const result = await host.writeEntityCrud({
      kind: 'legacy-publish',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
    return reply.code(201).send(result);
  });
  app.post<{ Params: Params }>(`${path}/:id/teams`, async (req, reply) => {
    const { account } = requireSession(db, req);
    const team = await host.writeEntityCrud({
      kind: 'team-create',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
    return reply.code(201).send(team);
  });
}

function registerClubs(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  app.get('/api/manage/teams/indicators', (req) => {
    requireSession(db, req);
    return managedTeamIndicators(db);
  });
  const path = '/api/manage/teams/:id';
  app.get<{ Params: Params }>(path, (req) => {
    requireSession(db, req);
    const team = managedTeam(db, req.params.id);
    const draft = readDraft(db, team.leagueId);
    return {
      team,
      published: Boolean(
        db.prepare('SELECT 1 FROM season_clubs WHERE team_id=? LIMIT 1').get(team.id),
      ),
      currentManager: db
        .prepare(
          `SELECT m.id,m.name FROM season_managers a
        JOIN seasons s ON s.id=a.season_id JOIN managers m ON m.id=a.manager_id
        WHERE a.team_id=? AND s.id=(
          SELECT id FROM seasons WHERE league_id=? AND schedule_published=1 ORDER BY number DESC LIMIT 1
        )`,
        )
        .get(team.id, team.leagueId),
      players: managedPlayers(db, team.id),
      draftRevision: draft.revision,
      draftManager: draft.draft.divisions
        .flatMap(({ teams }) => teams)
        .find(({ id }) => id === team.id)?.managerId,
      cities: readCities(db),
      parks: readAllParks(db),
      draftDivisions: draft.draft.divisions.map(({ id, name }) => ({ id, name })),
      draftDivision: draft.draft.divisions.find(({ teams }) =>
        teams.some(({ id }) => id === team.id),
      )?.id,
      draftCity: draft.draft.divisions
        .flatMap(({ teams }) => teams)
        .find(({ id }) => id === team.id)?.cityId,
    };
  });
  app.put<{ Params: Params }>(path, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'team',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.post<{ Params: Params }>(`${path}/manager-plan/reset`, async (req) => {
    const { account } = requireSession(db, req);
    return resetClubManagerPlan(db, host, req.params.id, account.username);
  });
  app.post<{ Params: Params }>(`${path}/manager-plan/shuffle`, async (req) => {
    const { account } = requireSession(db, req, true);
    return shuffleClubManagerPlan(db, host, req.params.id, account.username);
  });
  app.delete<{ Params: Params }>(path, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'team-delete',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.put<{ Params: Params }>(`${path}/roster`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'roster',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.post<{ Params: Params }>(`${path}/players`, async (req, reply) => {
    const { account } = requireSession(db, req);
    const player = await host.writeEntityCrud({
      kind: 'setup-player',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
    return reply.code(201).send(player);
  });
  app.post<{ Params: Params }>(`${path}/players/arsenals`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'team-arsenals',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.post<{ Params: Params }>(`${path}/players/reroll-abilities`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'team-abilities',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.post<{ Params: Params }>(`${path}/players/reroll-quirks`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'team-quirks',
      actor: account.username,
      id: req.params.id,
      input: req.body,
    });
  });
  app.get<{ Params: PlayerParams }>(`${path}/players/:player`, (req) => {
    requireSession(db, req);
    return {
      player: managedPlayer(db, req.params.id, req.params.player),
      team: managedTeam(db, req.params.id),
      cities: readCities(db),
    };
  });
  app.put<{ Params: PlayerParams }>(`${path}/players/:player`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'player',
      actor: account.username,
      id: req.params.id,
      player: req.params.player,
      input: req.body,
    });
  });
  app.post<{ Params: PlayerParams }>(`${path}/players/:player/reroll`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'player-reroll',
      actor: account.username,
      id: req.params.id,
      player: req.params.player,
      input: req.body,
    });
  });
  app.post<{ Params: PlayerParams }>(`${path}/players/:player/reroll-abilities`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'player-abilities',
      actor: account.username,
      id: req.params.id,
      player: req.params.player,
      input: req.body,
    });
  });
  app.post<{ Params: PlayerParams }>(`${path}/players/:player/replace`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'replace-player',
      actor: account.username,
      id: req.params.id,
      player: req.params.player,
      input: req.body,
    });
  });
  app.post<{ Params: PlayerParams }>(`${path}/players/:player/retire`, async (req) => {
    const { account } = requireSession(db, req);
    return host.writeEntityCrud({
      kind: 'retire-player',
      actor: account.username,
      id: req.params.id,
      player: req.params.player,
      input: req.body,
    });
  });
}

async function resetClubManagerPlan(
  db: DatabaseSync,
  host: HostPlayback,
  teamId: string,
  username: string,
) {
  const team = managedTeam(db, teamId);
  const season = db
    .prepare(
      'SELECT id FROM seasons WHERE league_id=? AND schedule_published=1 ORDER BY number DESC LIMIT 1',
    )
    .get(team.leagueId) as { id: string } | undefined;
  if (!season) conflict('This club has no active published season.');
  const manager = readSeasonManager(db, season.id, team.id);
  if (!manager) conflict('Assign a manager in the active season before resetting the plan.');
  const roster = readTeamRoster(db, team.id);
  if (!roster) conflict('This club has no active roster to use as a baseline.');
  const row = db
    .prepare('SELECT plan FROM manager_working_plans WHERE season_id=? AND team_id=?')
    .get(season.id, team.id) as { plan: string } | undefined;
  const previous = row ? (JSON.parse(row.plan) as ManagerWorkingPlan) : undefined;
  const reset = resetManagerWorkingPlan(roster, manager, previous);
  const plan = JSON.stringify(reset);
  await host.writeManagerPlan(
    row
      ? {
          sql: 'UPDATE manager_working_plans SET plan=? WHERE season_id=? AND team_id=? AND plan=?',
          values: [plan, season.id, team.id, row.plan],
        }
      : {
          sql: 'INSERT INTO manager_working_plans(season_id,team_id,plan) VALUES(?,?,?) ON CONFLICT DO NOTHING',
          values: [season.id, team.id, plan],
        },
  );
  const current = db
    .prepare('SELECT plan FROM manager_working_plans WHERE season_id=? AND team_id=?')
    .get(season.id, team.id) as { plan: string } | undefined;
  if (!current) conflict('The manager plan changed before it could be reset. Try again.');
  const currentPlan = JSON.parse(current.plan) as ManagerWorkingPlan;
  if (currentPlan.workingRevision !== reset.workingRevision)
    conflict('The manager plan changed before it could be reset. Try again.');
  await host.writeActivity(username, 'Reset manager plan', team.name);
  return { reset: true };
}

async function shuffleClubManagerPlan(
  db: DatabaseSync,
  host: HostPlayback,
  teamId: string,
  username: string,
) {
  const team = managedTeam(db, teamId);
  const season = readSeason(db, team.leagueId);
  if (!season?.schedulePublished) conflict('This club has no active published season.');
  const manager = readSeasonManager(db, season.id, team.id);
  if (!manager) conflict('Assign a manager in the active season before shuffling the plan.');
  const previous = db
    .prepare('SELECT plan FROM manager_working_plans WHERE season_id=? AND team_id=?')
    .get(season.id, team.id) as { plan: string } | undefined;
  const roster = readTeamRoster(db, team.id);
  if (!roster) conflict('This club has no active roster to shuffle.');
  const tuningId = tuningForNewGame(season.engine, season.tuningProfile);
  const tuning = leagueTuningProfiles[tuningId];
  if (season.engine < 7 || !tuning.lineup || !tuning.managerStrategy)
    conflict('Manager shuffling is not available for this season.');
  const injuredList = readInjuredList(db, team.id);
  const managedRoster = prepareManagerStrategy(
    db,
    { ...roster, team: { ...roster.team, managerStrategy: undefined }, injuredList },
    season.id,
    manager,
    tuning.lineup,
    Boolean(tuning.differentiation?.quirks),
    tuning.managerStrategy,
  );
  const strategy = managedRoster.team.managerStrategy;
  const startingPitcher = managedRoster.rotation.find(
    ({ id }) => !injuredList.some((injury) => injury.id === id),
  );
  if (!strategy || !startingPitcher)
    conflict('The club has no manager strategy or healthy starter.');
  const lineupWorkload = recentLineupWorkload(db, team.id, season.id, undefined, true);
  const next = shuffledManagerPlan(
    strategy,
    {
      ...managedRoster.team,
      lineup: managedRoster.lineup,
      startingPitcher,
      available: { bench: managedRoster.bench, relief: [] },
    },
    { ...managedRoster, injuredList },
    lineupWorkload,
    tuning.lineup,
    pitchingScoutPercentiles(db, team.leagueId, managedRoster.rotation),
  );
  const statement = previous
    ? {
        sql: 'UPDATE manager_working_plans SET plan=? WHERE season_id=? AND team_id=? AND plan=?',
        values: [JSON.stringify(next), season.id, team.id, previous.plan],
        expectChanges: 1,
      }
    : {
        sql: 'INSERT INTO manager_working_plans(season_id,team_id,plan) VALUES(?,?,?) ON CONFLICT DO NOTHING',
        values: [season.id, team.id, JSON.stringify(next)],
        expectChanges: 1,
      };
  try {
    await host.writeManagerPlan(statement);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'The manager plan changed before it could be saved.'
    )
      conflict('The manager plan changed before shuffling. Try again.');
    throw error;
  }
  await host.writeActivity(username, 'Shuffled manager plan', team.name);
  return { shuffled: true, workingRevision: next.workingRevision };
}

function pitchingScoutPercentiles(
  db: DatabaseSync,
  leagueId: string,
  rotation: readonly { readonly id: string }[],
) {
  const percentiles: Record<string, number> = {};
  for (const { id } of rotation) {
    const pitching = readScoutingReport(db, leagueId, id)?.pitching;
    if (pitching?.status === 'ready' && pitching.percentile !== undefined)
      percentiles[id] = pitching.percentile;
  }
  return percentiles;
}
