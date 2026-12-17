import { requestPlayerRetirement } from '#server/management/players/retirement';
import { registerLeagueCreations } from './league-creations.ts';
import { registerOffseason } from '#server/routes/management/offseason/routes';
import { registerPublicationRoutes } from '#server/routes/management/publication/routes';
import { previewPublication } from '#server/management/publication/options';
import { checkPublicationPreview } from '#server/management/publication/preview';
import { saveRegion } from '#server/cities/regions/regions';
import {
  assignTeamToPark,
  createPark,
  deletePark,
  readAllParks,
  readCityTeams,
  readParks,
  savePark,
} from '#server/cities/parks/repository';
import { addSetupPlayer } from '#server/management/players/team-setup';
import { registerManagerManagement } from './managers.ts';
import { registerArtworkManagement } from './artwork.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { HostPlayback } from '#server/league/running/host-playback';
import { activity } from '#server/management/accounts';
import { readSeasonManager } from '#server/league/managers/assignments';
import { readTeamRoster } from '#server/league/repository';
import { readSeason } from '#server/league/repository';
import { readInjuredList } from '#server/league/workload/injured-list';
import { recentLineupWorkload } from '#server/league/workload/lineup-workload';
import {
  prepareManagerStrategy,
  resetManagerWorkingPlan,
} from '#server/league/managers/strategy/repository';
import { readScoutingReport } from '#server/league/scouting/repository';
import { shuffledManagerPlan } from '#server/league/managers/strategy/shuffle';
import type { ManagerWorkingPlan } from '#models/league/manager-strategy';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { tuningForNewGame } from '#data/simulation/season-engine';
import {
  createManagedLeague,
  createManagedTeam,
  managedLeagues,
  managedTeam,
  managedTeams,
  removeLeague,
  removeTeam,
  saveManagedLeague,
  saveManagedTeam,
} from '#server/management/leagues/clubs';
import {
  managedLeague,
  addDraftDivision,
  publishDraft,
  readDraft,
  saveDraft,
  playbackSeasonGroup,
} from '#server/management/leagues/drafts';
import { compatibleLeagueDraft } from '#server/management/leagues/compatible';
import { ManagementError } from '#errors/custom-errors';
import { conflict, invalid, object } from '#server/management/errors';
import {
  managedPlayer,
  managedPlayers,
  reorderRoster,
  replacePlayer,
  rerollManagedPlayer,
  rerollManagedPlayerAbilities,
  rerollManagedTeamAbilities,
  savePlayer,
} from '#server/management/players/rosters';
import {
  deleteCity,
  namePools,
  previewNames,
  readWorld,
  readCity,
  saveCity,
  saveWorld,
} from '#server/management/world/world';
import { registerPlayerDirectory } from './player-directory.ts';
import { registerEditorAuth, requireSession } from './auth.ts';
import { registerWorldAdministration } from './admin.ts';
import { registerFarmManagement } from './farms.ts';
import { registerClosures } from './closures.ts';
import { pairingIssue } from '#server/management/leagues/drafts';

type Params = { id: string };
type ParkParams = { id: string; parkId: string };
type PlayerParams = { id: string; player: string };

export function registerManagement(
  app: FastifyInstance,
  db: DatabaseSync,
  directBootstrap: boolean,
  host: HostPlayback,
) {
  app.get('/api/world', (_req, reply) =>
    reply.header('cache-control', 'no-store').send(readWorld(db)),
  );
  void app.register(async (scope) => {
    scope.addHook('onRequest', async (req, reply) => {
      reply.header('cache-control', 'no-store');
      if (req.method !== 'GET' && host.busy())
        throw new ManagementError(409, 'World maintenance is in progress. Try again shortly.');
    });
    scope.setErrorHandler((error, req, reply) => {
      if (error instanceof ManagementError)
        return reply.code(error.statusCode).send({ error: error.message });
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
    registerEditorAuth(scope, db, directBootstrap);
    registerLeagueCreations(scope, db);
    registerWorldAdministration(scope, db, host);
    registerFarmManagement(scope, db, host);
    registerClosures(scope, db, host);
    registerArtworkManagement(scope, db);
    registerWorld(scope, db);
    registerLeagues(scope, db, host);
    registerOffseason(scope, db, host);
    registerPublicationRoutes(scope, db, host);
    registerClubs(scope, db, host);
    registerPlayerDirectory(scope, db);
    registerManagerManagement(scope, db);
  });
}

function registerWorld(app: FastifyInstance, db: DatabaseSync) {
  const path = '/api/manage/world';
  app.get(path, (req) => {
    requireSession(db, req, true);
    return readWorld(db, true);
  });
  app.put(path, (req) => {
    const { account } = requireSession(db, req, true);
    const world = saveWorld(db, req.body);
    activity(db, account.username, 'Updated world', world.name);
    return world;
  });
  app.put<{ Params: Params }>(`${path}/regions/:id`, (req) => {
    const { account } = requireSession(db, req, true);
    const region = saveRegion(db, req.params.id, req.body);
    activity(db, account.username, 'Updated region', region.name);
    return region;
  });
  app.get<{ Querystring: { locale?: string; seed?: string } }>(`${path}/names`, (req) => {
    requireSession(db, req, true);
    return previewNames(
      readWorld(db, true),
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
  app.post(`${path}/cities`, (req) => {
    const { account } = requireSession(db, req, true);
    const city = saveCity(db, undefined, req.body);
    activity(db, account.username, 'Created city', city!.name);
    return city;
  });
  app.put<{ Params: Params }>(`${path}/cities/:id`, (req) => {
    const { account } = requireSession(db, req, true);
    const city = saveCity(db, req.params.id, req.body);
    activity(db, account.username, 'Updated city', city!.name);
    return city;
  });
  app.delete<{ Params: Params }>(`${path}/cities/:id`, (req, reply) => {
    const { account } = requireSession(db, req, true);
    deleteCity(db, req.params.id, Number(object(req.body).revision));
    activity(db, account.username, 'Deleted city', req.params.id);
    return reply.code(204).send();
  });
  app.post<{ Params: Params }>(`${path}/cities/:id/parks`, (req, reply) => {
    const { account } = requireSession(db, req, true);
    const park = createPark(db, req.params.id, req.body);
    activity(db, account.username, 'Created park', `${park.name} · ${req.params.id}`);
    return reply.code(201).send(park);
  });
  app.put<{ Params: ParkParams }>(`${path}/cities/:id/parks/:parkId`, (req) => {
    const { account } = requireSession(db, req, true);
    const park = savePark(db, req.params.id, req.params.parkId, req.body);
    activity(db, account.username, 'Updated park', park.name);
    return park;
  });
  app.delete<{ Params: ParkParams }>(`${path}/cities/:id/parks/:parkId`, (req, reply) => {
    const { account } = requireSession(db, req, true);
    deletePark(db, req.params.id, req.params.parkId, Number(object(req.body).revision));
    activity(db, account.username, 'Deleted park', req.params.parkId);
    return reply.code(204).send();
  });
  app.post<{ Params: ParkParams }>(`${path}/cities/:id/parks/:parkId/teams`, (req) => {
    const { account } = requireSession(db, req, true);
    const body = object(req.body);
    assignTeamToPark(db, req.params.id, req.params.parkId, body);
    activity(db, account.username, 'Assigned team to park', String(body.teamId));
    return { ok: true };
  });
}

function registerLeagues(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  const path = '/api/manage/leagues';
  app.get(path, (req) => {
    requireSession(db, req);
    return managedLeagues(db);
  });
  app.post(path, (req, reply) => {
    const { account } = requireSession(db, req);
    const league = createManagedLeague(db, req.body);
    activity(db, account.username, 'Created league', league.name);
    return reply.code(201).send(league);
  });
  app.get<{ Params: Params }>(`${path}/:id`, (req) => {
    requireSession(db, req);
    const { id } = req.params;
    return {
      league: managedLeague(db, id),
      draft: readDraft(db, id),
      pairingIssue: pairingIssue(db, id),
      clubs: managedTeams(db, id),
      cities: readWorld(db).cities,
      parks: readAllParks(db),
      compatible: compatibleLeagueDraft(db, id),
    };
  });
  app.put<{ Params: Params }>(`${path}/:id`, (req) => {
    const { account } = requireSession(db, req);
    const league = saveManagedLeague(db, req.params.id, req.body);
    activity(db, account.username, 'Updated league', league.name);
    return league;
  });
  app.put<{ Params: Params }>(`${path}/:id/playback`, async (req) => {
    const { account } = requireSession(db, req);
    const { seasonId, paused } = object(req.body);
    if (typeof paused !== 'boolean') invalid('Choose whether to pause or resume.');
    const league = managedLeague(db, req.params.id);
    const seasons = playbackSeasonGroup(db, readSeason(db, league.id));
    if (!league.playback || league.playback.seasonId !== seasonId || !seasons)
      conflict('Only an active season or interleague pair can be paused.');
    db.prepare(
      `UPDATE seasons SET playback_paused=? WHERE id IN (${seasons.map(() => '?').join(',')})`,
    ).run(Number(paused), ...seasons.map(({ id }) => id));
    if (paused) await host.pause(league.playback.seasonId);
    activity(
      db,
      account.username,
      paused ? 'Paused season playback' : 'Resumed season playback',
      league.name,
    );
    return managedLeague(db, league.id);
  });
  app.delete<{ Params: Params }>(`${path}/:id`, (req, reply) => {
    const { account } = requireSession(db, req);
    const action = removeLeague(db, req.params.id, object(req.body).revision);
    activity(db, account.username, action, req.params.id);
    return reply.code(204).send();
  });
  app.put<{ Params: Params }>(`${path}/:id/draft`, (req) => {
    const { account } = requireSession(db, req);
    const draft = saveDraft(db, req.params.id, req.body);
    activity(db, account.username, 'Updated season draft', req.params.id);
    return draft;
  });
  app.post<{ Params: Params }>(`${path}/:id/divisions`, (req) => {
    const { account } = requireSession(db, req);
    const draft = addDraftDivision(db, req.params.id, req.body);
    activity(db, account.username, 'Added draft division', req.params.id);
    return draft;
  });
  app.get<{ Params: Params }>(`${path}/:id/preview`, (req) => {
    requireSession(db, req);
    const { draft } = readDraft(db, req.params.id);
    return {
      ...previewPublication(db, req.params.id, host.now()),
      partnerRevision: draft.partner ? readDraft(db, draft.partner).revision : null,
    };
  });
  app.post<{ Params: Params }>(`${path}/:id/publish`, (req, reply) => {
    const { account } = requireSession(db, req);
    const { revision, partnerRevision } = object(req.body);
    const previewKey = object(req.body).previewKey;
    if (typeof previewKey === 'string')
      checkPublicationPreview(db, req.params.id, host.now(), null, previewKey);
    const result = publishDraft(db, req.params.id, revision, partnerRevision, host.now());
    activity(db, account.username, 'Published season', req.params.id);
    return reply.code(201).send(result);
  });
  app.post<{ Params: Params }>(`${path}/:id/teams`, (req, reply) => {
    const { account } = requireSession(db, req);
    const team = createManagedTeam(db, req.params.id, req.body);
    activity(db, account.username, 'Created club', team.name);
    return reply.code(201).send(team);
  });
}

function registerClubs(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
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
      cities: readWorld(db).cities,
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
  app.put<{ Params: Params }>(path, (req) => {
    const { account } = requireSession(db, req);
    const team = saveManagedTeam(db, req.params.id, req.body);
    activity(db, account.username, 'Updated club', team.name);
    return team;
  });
  app.post<{ Params: Params }>(`${path}/manager-plan/reset`, async (req) => {
    const { account } = requireSession(db, req);
    return resetClubManagerPlan(db, host, req.params.id, account.username);
  });
  app.post<{ Params: Params }>(`${path}/manager-plan/shuffle`, async (req) => {
    const { account } = requireSession(db, req, true);
    return shuffleClubManagerPlan(db, host, req.params.id, account.username);
  });
  app.delete<{ Params: Params }>(path, (req) => {
    const { account } = requireSession(db, req);
    const result = removeTeam(db, req.params.id, object(req.body).revision);
    activity(
      db,
      account.username,
      result.archived ? 'Archived club for next season' : 'Deleted club',
      req.params.id,
    );
    return result;
  });
  app.put<{ Params: Params }>(`${path}/roster`, (req) => {
    const { account } = requireSession(db, req);
    const players = reorderRoster(db, req.params.id, req.body);
    activity(db, account.username, 'Reordered roster', req.params.id);
    return players;
  });
  app.post<{ Params: Params }>(`${path}/players`, (req, reply) => {
    const { account } = requireSession(db, req);
    const player = addSetupPlayer(db, req.params.id, req.body);
    activity(db, account.username, 'Added setup player', player.id);
    return reply.code(201).send(player);
  });
  app.post<{ Params: Params }>(`${path}/players/reroll-abilities`, (req) => {
    const { account } = requireSession(db, req);
    const players = rerollManagedTeamAbilities(db, req.params.id, req.body);
    activity(db, account.username, 'Re-rolled team abilities', req.params.id);
    return players;
  });
  app.get<{ Params: PlayerParams }>(`${path}/players/:player`, (req) => {
    requireSession(db, req);
    return {
      player: managedPlayer(db, req.params.id, req.params.player),
      team: managedTeam(db, req.params.id),
      cities: readWorld(db).cities,
    };
  });
  app.put<{ Params: PlayerParams }>(`${path}/players/:player`, (req) => {
    const { account } = requireSession(db, req);
    const player = savePlayer(db, req.params.id, req.params.player, req.body);
    activity(db, account.username, 'Updated player', player.id);
    return player;
  });
  app.post<{ Params: PlayerParams }>(`${path}/players/:player/reroll`, (req) => {
    const { account } = requireSession(db, req);
    const player = rerollManagedPlayer(db, req.params.id, req.params.player, req.body);
    activity(db, account.username, 'Re-rolled player', player.id);
    return player;
  });
  app.post<{ Params: PlayerParams }>(`${path}/players/:player/reroll-abilities`, (req) => {
    const { account } = requireSession(db, req);
    const player = rerollManagedPlayerAbilities(db, req.params.id, req.params.player, req.body);
    activity(db, account.username, 'Re-rolled player abilities', player.id);
    return player;
  });
  app.post<{ Params: PlayerParams }>(`${path}/players/:player/replace`, (req) => {
    const { account } = requireSession(db, req);
    const players = replacePlayer(db, req.params.id, req.params.player, req.body);
    activity(db, account.username, 'Retired or replaced player', req.params.player);
    return players;
  });
  app.post<{ Params: PlayerParams }>(`${path}/players/:player/retire`, (req) => {
    const { account } = requireSession(db, req);
    requestPlayerRetirement(db, req.params.id, req.params.player, req.body);
    activity(db, account.username, 'Requested player retirement', req.params.player);
    return {
      retirementPending: Boolean(
        db
          .prepare('SELECT 1 FROM pending_player_retirements WHERE player_id=?')
          .get(req.params.player),
      ),
    };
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
  activity(db, username, 'Reset manager plan', team.name);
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
  activity(db, username, 'Shuffled manager plan', team.name);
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
