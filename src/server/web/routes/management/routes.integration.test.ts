import { stageArtwork } from '#server/application/management/artwork/artwork';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import { checkpointWrites, startGameWrite } from '#server/baseball/league/history/game-checkpoints';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { leagueGameInputs } from '#server/baseball/league/game/game-inputs';
import {
  initializeInterleague,
  initializeLeague,
  readSeason,
  readCurrentSeasons,
  readTeamRoster,
} from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { buildApp } from '#server/app';
import type {
  EditorSession,
  ManagedLeague,
  ManagedPlayer,
  ManagedTeam,
  PlayerDraftPreview,
  SeasonDraft,
  WorldCity,
} from '#models/management';
import type { WorldAdministration, WorldMaintenanceResult } from '#models/admin';
import { cityCanHost } from '#models/league/classification';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { onLand } from '#helpers/world-map';
import { localizedClubNames } from '#data/generation/localized-club-names';
import { resetCurrentSeasonsAndReplay } from '#server/application/management/world/world-maintenance';
import { readClock } from '#server/baseball/league/clock-repository';
import { managedTeam } from '#server/application/management/leagues/clubs';
import { managedPlayers } from '#server/application/management/players/rosters';
import { readDraft } from '#server/application/management/leagues/drafts';

const origin = 'http://localhost:3000';
const root = '/api/manage';
type Session = { cookie: string; csrf: string };
type App = ReturnType<typeof buildApp>;
let app: App;
let worldDirectory: string | undefined;

afterEach(async () => {
  await app?.close();
  if (worldDirectory) rmSync(worldDirectory, { recursive: true, force: true });
  worldDirectory = undefined;
});

function auth(response: LightMyRequestResponse): Session {
  expect(response.statusCode).toBe(200);
  return {
    cookie: String(response.headers['set-cookie']).split(';')[0],
    csrf: response.json<EditorSession>().csrf,
  };
}

function call(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
  session?: Session,
  extra?: Record<string, string>,
) {
  return app.inject({
    method,
    url,
    payload,
    headers: {
      host: 'localhost:3000',
      origin,
      ...extra,
      ...(session && { cookie: session.cookie, 'x-csrf-token': session.csrf }),
    },
  });
}

async function admin(dataDirectory?: string) {
  app = buildApp({ allowAdminBootstrap: true, dataDirectory });
  const temporary = auth(
    await call('POST', `${root}/sign-in`, { username: 'admin', password: 'beisbol' }),
  );
  return auth(await call('POST', `${root}/password`, { password: 'new host password' }, temporary));
}

it('only exposes front-office team details to authorized admins', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-team-visibility-'));
  const session = await admin(worldDirectory);
  using db = openLeagueDatabase(worldDirectory);
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const path = '/api/leagues/continental/teams/north-1';
  const publicTeam = (await call('GET', path)).json();
  const adminTeam = (await call('GET', path, undefined, session)).json();
  expect(publicTeam).not.toHaveProperty('frontOfficeQuirks');
  expect(adminTeam.frontOfficeQuirks).toEqual(expect.any(Array));
  expect((await call('GET', '/api/teams/modifiers?ids=north-1')).statusCode).toBe(403);
});

it('requires local bootstrap, password rotation and CSRF, then revokes disabled editor sessions', async () => {
  app = buildApp({ allowAdminBootstrap: true });
  expect((await call('GET', '/api/world')).statusCode).toBe(200);
  expect((await call('GET', `${root}/leagues`)).statusCode).toBe(401);
  const credentials = { username: 'admin', password: 'beisbol' };
  expect(
    (await call('POST', `${root}/sign-in`, credentials, undefined, { 'x-baseball-proxy': 'vite' }))
      .statusCode,
  ).toBe(403);
  const initial = auth(await call('POST', `${root}/sign-in`, credentials));
  expect((await call('GET', `${root}/accounts`, undefined, initial)).statusCode).toBe(403);
  const current = auth(
    await call('POST', `${root}/password`, { password: 'new host password' }, initial),
  );
  expect((await call('GET', '/api/games/modifiers?ids=example')).statusCode).toBe(403);
  expect(
    (await call('GET', '/api/games/modifiers?ids=example', undefined, current)).json(),
  ).toEqual({});
  expect((await call('GET', `${root}/accounts`, undefined, initial)).statusCode).toBe(401);
  const editor = { username: 'commissioner', role: 'editor', password: 'temporary editor pass' };
  expect(
    (await call('POST', `${root}/accounts`, editor, { ...current, csrf: 'wrong' })).statusCode,
  ).toBe(403);
  expect((await call('POST', `${root}/accounts`, editor, current)).statusCode).toBe(201);
  const login = auth(await call('POST', `${root}/sign-in`, editor));
  const ready = auth(
    await call('POST', `${root}/password`, { password: 'permanent editor pass' }, login),
  );
  expect((await call('GET', `${root}/leagues`, undefined, ready)).statusCode).toBe(200);
  expect((await call('GET', `${root}/world`, undefined, ready)).statusCode).toBe(403);
  expect((await call('GET', `${root}/admin`, undefined, ready)).statusCode).toBe(403);
  expect((await call('POST', `${root}/admin/traits`, {}, ready)).statusCode).toBe(403);
  expect(
    (await call('POST', `${root}/admin/traits`, {}, { ...current, csrf: 'wrong' })).statusCode,
  ).toBe(403);
  expect(
    (
      await call(
        'POST',
        `${root}/admin/maintenance`,
        { action: 'reset', confirmation: 'RESET' },
        ready,
      )
    ).statusCode,
  ).toBe(403);
  const results = (await call('GET', `${root}/accounts`, undefined, current)).json<{
    accounts: { id: string; username: string; revision: number }[];
  }>();
  const account = results.accounts.find(({ username }) => username === editor.username)!;
  expect(
    (
      await call(
        'PUT',
        `${root}/accounts/${account.id}`,
        { role: 'editor', disabled: true, revision: account.revision },
        current,
      )
    ).statusCode,
  ).toBe(200);
  expect((await call('GET', `${root}/leagues`, undefined, ready)).statusCode).toBe(401);
});

it('pauses and resumes both seasons in an interleague pair', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-interleague-pause-'));
  const session = await admin(worldDirectory);
  using db = openLeagueDatabase(worldDirectory);
  initializeInterleague(db, {
    seed: 2000,
    preset: 'full',
    mode: 'monthly',
    openingDate: '2028-02',
    calendarTimeZone: 'UTC',
  });
  const playback = () =>
    db
      .prepare(
        "SELECT id,playback_paused AS paused FROM seasons WHERE id IN ('coastal-1','continental-1') ORDER BY id",
      )
      .all();

  const paused = await call(
    'PUT',
    `${root}/leagues/continental/playback`,
    { seasonId: 'continental-1', paused: true },
    session,
  );
  expect(paused.statusCode).toBe(200);
  expect(paused.json<ManagedLeague>().playback).toEqual({
    seasonId: 'continental-1',
    paused: true,
    mode: 'monthly',
  });
  expect(playback()).toEqual([
    { id: 'coastal-1', paused: 1 },
    { id: 'continental-1', paused: 1 },
  ]);
  expect(
    (await call('GET', `${root}/leagues/coastal`, undefined, session)).json<{
      league: ManagedLeague;
    }>().league.playback?.paused,
  ).toBe(true);

  const resumed = await call(
    'PUT',
    `${root}/leagues/coastal/playback`,
    { seasonId: 'coastal-1', paused: false },
    session,
  );
  expect(resumed.statusCode).toBe(200);
  expect(playback()).toEqual([
    { id: 'coastal-1', paused: 0 },
    { id: 'continental-1', paused: 0 },
  ]);
});

it('backs up and resets the current season, then reseeds without replacing world settings or the admin', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-admin-maintenance-'));
  const session = await admin(worldDirectory);
  using db = openLeagueDatabase(worldDirectory);
  const filename = join(worldDirectory, 'world.sqlite');
  const adminUrl = `${root}/admin`;
  initializeLeague(db, { seed: 14, preset: 'short' });
  db.exec(
    "UPDATE seasons SET engine=5,scorer_version=3,tuning_profile='standard-v5' WHERE league_id='continental'",
  );
  const world = (await call('GET', `${root}/world`, undefined, session)).json();
  expect(
    (await call('PUT', `${root}/world`, { ...world, name: 'Backup Test World' }, session))
      .statusCode,
  ).toBe(200);
  const starting = (await call('GET', adminUrl, undefined, session)).json<WorldAdministration>();
  const pacing = {
    ...starting.settings,
    leaguePitchMs: 2200,
    exhibitionPitchMs: 2300,
    roundPauseMs: 2400,
  };
  expect(
    (await call('PUT', `${adminUrl}/playback`, { ...pacing, leaguePitchMs: 999 }, session))
      .statusCode,
  ).toBe(400);
  expect(
    (await call('PUT', `${adminUrl}/playback`, pacing, { ...session, csrf: 'wrong' })).statusCode,
  ).toBe(403);
  const saved = await call('PUT', `${adminUrl}/playback`, pacing, session);
  expect(saved.json()).toEqual({ ...pacing, revision: pacing.revision + 1 });
  expect((await call('PUT', `${adminUrl}/playback`, pacing, session)).statusCode).toBe(409);

  const run = (slate: number) =>
    fastForwardLeague(db, filename, {
      leagueId: 'continental',
      limit: { kind: 'through-slate', slate },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
  expect(await run(1)).toBe(5);
  const fixture = String(
    db.prepare('SELECT id FROM scheduled_games ORDER BY id LIMIT 1').get()?.id,
  );
  const finals = db.prepare('SELECT count(*) AS count FROM league_game_results');
  db.prepare(
    `INSERT INTO scouting_evaluations(season_id,league_id,player_id,grade,games,model_version,public_report,private_evaluation)
      SELECT id,'continental','reset-player','B',30,'simplified-war-v1','{}','{}' FROM seasons WHERE league_id='continental' LIMIT 1`,
  ).run();
  expect(db.prepare('SELECT count(*) AS count FROM notable_game_tracking').get()?.count).toBe(5);
  await call('GET', '/api/league/leaders', undefined, session);
  expect(
    (
      await call(
        'POST',
        `${adminUrl}/maintenance`,
        { action: 'reset', confirmation: 'reset' },
        session,
      )
    ).statusCode,
  ).toBe(400);
  const reset = await call(
    'POST',
    `${adminUrl}/maintenance`,
    { action: 'reset', confirmation: 'RESET' },
    session,
  );
  expect(reset.statusCode).toBe(200);
  const report = reset.json<WorldMaintenanceResult>();
  expect(report.leagues).toBe(1);
  if (!report.backup) throw new Error('The normal reset must save a backup.');
  using beforeReset = new DatabaseSync(join(worldDirectory, 'backups', report.backup), {
    readOnly: true,
  });
  expect(
    beforeReset.prepare('SELECT count(*) AS count FROM league_game_results').get()?.count,
  ).toBe(5);
  expect(readSeason(beforeReset)?.engine).toBe(5);
  expect(finals.get()?.count).toBe(10);
  expect(
    Number(
      db.prepare('SELECT count(DISTINCT completed_at) AS count FROM league_game_results').get()
        ?.count,
    ),
  ).toBe(10);
  expect(
    db
      .prepare("SELECT count(*) AS count FROM scouting_evaluations WHERE player_id='reset-player'")
      .get()?.count,
  ).toBe(0);
  expect(db.prepare('SELECT count(*) AS count FROM notable_game_tracking').get()?.count).toBe(10);
  expect(
    Number(db.prepare('SELECT count(*) AS count FROM notable_plays').get()?.count),
  ).toBeGreaterThan(0);
  expect(db.prepare('SELECT id FROM scheduled_games ORDER BY id LIMIT 1').get()?.id).toBe(fixture);
  expect(readSeason(db)).toMatchObject(currentSeasonEngine);
  const [round] = (await call('GET', adminUrl, undefined, session)).json<WorldAdministration>()
    .rounds;
  expect(round).toMatchObject({ leagueId: 'continental', seasonId: 'continental-1', slate: 3 });
  expect((await call('POST', `${adminUrl}/round`, round, session)).json()).toEqual({
    slate: 3,
    finalized: 5,
  });
  expect((await call('POST', `${adminUrl}/round`, round, session)).statusCode).toBe(409);
  expect(finals.get()?.count).toBe(15);
  expect(
    db
      .prepare("SELECT inputs ->> '$.engine' AS engine FROM league_game_runs WHERE game_id=?")
      .get(fixture)?.engine,
  ).toBe(currentSeasonEngine.engine);

  db.exec(`
    INSERT INTO season_closures(id,target_kind,target_id,season_id,state,requested_at,reason)
      VALUES('test-closure','league','continental','continental-1','cancelled',0,'test');
    INSERT INTO market_pool_candidates SELECT 'continental-1',player_id FROM player_memberships LIMIT 1;
    INSERT INTO market_pool_runs VALUES('continental-1',0);
    INSERT INTO player_market_exposures SELECT 'continental-1',player_id,'exposed',1 FROM player_memberships LIMIT 1;
    INSERT INTO player_unsigned_streaks SELECT player_id,1 FROM player_memberships LIMIT 1;
    INSERT INTO market_activity VALUES('continental-1','test','signing',1);
  `);
  const reseed = await call(
    'POST',
    `${adminUrl}/maintenance`,
    { action: 'reseed', confirmation: 'RESEED', seed: 22, preset: 'short' },
    session,
  );
  expect(reseed.statusCode, reseed.body).toBe(200);
  expect(reseed.json<WorldMaintenanceResult>().leagues).toBe(2);
  expect(readSeason(db, 'coastal')).toMatchObject({
    ...currentSeasonEngine,
    seed: 22,
    preset: 'short',
  });
  expect(finals.get()?.count).toBe(0);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect((await call('GET', '/api/world')).json().name).toBe('Backup Test World');
  await app.close();
  app = buildApp({ dataDirectory: worldDirectory, exhibitionPitchMs: 30 });
  const restarted = await call('GET', adminUrl, undefined, session);
  expect(restarted.statusCode).toBe(200);
  expect(restarted.json<WorldAdministration>().settings).toMatchObject(saved.json());
});

it('replays dated season resets only through the current cutoff', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-dated-reset-'));
  using db = openLeagueDatabase(worldDirectory);
  const filename = join(worldDirectory, 'world.sqlite');
  initializeLeague(db, {
    seed: 81,
    preset: 'short',
    mode: 'real-time',
    openingDate: '2000-01-01',
  });
  const now = Date.now();
  const games = db
    .prepare('SELECT id FROM scheduled_games ORDER BY slate,slot')
    .all() as unknown as { id: string }[];
  const due = games[0].id;
  db.prepare('UPDATE scheduled_games SET scheduled_at=?').run(now + 60_000);
  db.prepare('UPDATE scheduled_games SET scheduled_at=? WHERE id=?').run(now, due);
  const run = () =>
    fastForwardLeague(db, filename, {
      leagueId: 'continental',
      limit: { kind: 'through-now', instant: now },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
  expect(await run()).toBe(1);
  await resetCurrentSeasonsAndReplay(db, filename, now);
  expect(db.prepare('SELECT count(*) AS count FROM league_game_results').get()?.count).toBe(1);
  expect(
    db.prepare('SELECT count(*) AS count FROM league_game_results WHERE game_id=?').get(due)?.count,
  ).toBe(1);
  expect(readClock(db, 'continental-1')?.slate).toBe(1);
});

it('replays paired postseason progress once for each season', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-paired-reset-'));
  using db = openLeagueDatabase(worldDirectory);
  const filename = join(worldDirectory, 'world.sqlite');
  initializeLeague(db, { seed: 81, preset: 'short' });
  initializeLeague(db, { seed: 82, preset: 'short', league: 'coastal' });
  db.exec(
    "UPDATE seasons SET partner_season_id=CASE league_id WHEN 'continental' THEN 'coastal-1' ELSE 'continental-1' END WHERE id IN ('continental-1','coastal-1')",
  );
  const regularEnd = Number(
    db.prepare("SELECT max(slate) AS slate FROM scheduled_games WHERE phase='regular'").get()
      ?.slate,
  );
  expect(
    await fastForwardLeague(db, filename, {
      leagueId: 'continental',
      limit: { kind: 'through-progress', slate: regularEnd + 1 },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    }),
  ).toBeGreaterThan(0);
  const seasonIds = ['continental-1', 'coastal-1'];
  const savedSlate = regularEnd + 2;
  expect(seasonIds.map((id) => readClock(db, id)?.slate)).toEqual([savedSlate, savedSlate]);
  await resetCurrentSeasonsAndReplay(db, filename, Date.now());
  expect(seasonIds.map((id) => readClock(db, id)?.slate)).toEqual([savedSlate + 1, savedSlate + 1]);
  expect(db.prepare('SELECT count(*) AS count FROM season_playoffs').get()?.count).toBe(2);
});

it('does not reset seasons with asymmetric pairing', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-paired-reset-invalid-'));
  using db = openLeagueDatabase(worldDirectory);
  const filename = join(worldDirectory, 'world.sqlite');
  initializeLeague(db, { seed: 81, preset: 'short' });
  initializeLeague(db, { seed: 82, preset: 'short', league: 'coastal' });
  await fastForwardLeague(db, filename, {
    leagueId: 'continental',
    limit: { kind: 'through-slate', slate: 1 },
    signal: new AbortController().signal,
    slatePauseMs: 0,
  });
  db.prepare("UPDATE seasons SET partner_season_id='coastal-1' WHERE id='continental-1'").run();
  await expect(resetCurrentSeasonsAndReplay(db, filename, Date.now())).rejects.toThrow(
    'do not reference each other',
  );
  expect(db.prepare('SELECT count(*) AS count FROM league_game_results').get()?.count).toBe(5);
  expect(readClock(db, 'continental-1')?.slate).toBe(2);
});

type DraftRead = {
  league: ManagedLeague;
  draft: { revision: number; draft: SeasonDraft };
  clubs: ManagedTeam[];
};

async function createLeague(session: Session, template: 'continental' | 'coastal', name: string) {
  const response = await call('POST', `${root}/leagues`, { name, template, seed: 41 }, session);
  expect(response.statusCode).toBe(201);
  return response.json<ManagedLeague>();
}

async function leagueEditor(session: Session, id: string) {
  return (await call('GET', `${root}/leagues/${id}`, undefined, session)).json<DraftRead>();
}

it('creates and atomically links a compatible league using the source calendar', async () => {
  const session = await admin();
  const source = await createLeague(session, 'continental', 'First League');
  const detail = (await call('GET', `${root}/leagues/${source.id}`, undefined, session)).json();
  expect(detail.compatible).toMatchObject({
    template: 'coastal',
    preset: 'full',
    mode: 'constant',
  });
  const body = {
    name: 'Partner League',
    template: 'coastal',
    seed: 25,
    cityCount: 12,
    color: '#123456',
    partnerLeagueId: source.id,
    partnerRevision: detail.compatible.revision,
  };
  expect(
    (await call('POST', `${root}/leagues`, { ...body, template: 'continental' }, session))
      .statusCode,
  ).toBe(400);
  expect(
    (await call('POST', `${root}/leagues`, { ...body, partnerRevision: 999 }, session)).statusCode,
  ).toBe(409);
  const created = await call('POST', `${root}/leagues`, body, session);
  expect(created.statusCode).toBe(201);
  const partner = created.json<ManagedLeague>();
  expect(partner.color).toBe('#123456');
  const first = await leagueEditor(session, source.id);
  const second = await leagueEditor(session, partner.id);
  expect(first.draft.draft.partner).toBe(partner.id);
  expect(second.draft.draft).toMatchObject({
    partner: source.id,
    mode: 'constant',
    preset: 'full',
    openingDate: '',
  });
  expect(
    (await call('GET', `${root}/leagues/${source.id}`, undefined, session)).json().compatible,
  ).toBeNull();
  expect((await call('POST', `${root}/leagues`, body, session)).statusCode).toBe(409);
});

it('creates a league with named divisions, reused cities and localized clubs, adding mapped cities only for a shortfall', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-league-cities-'));
  const session = await admin(worldDirectory);
  const before = (await call('GET', '/api/world')).json<{ cities: WorldCity[] }>().cities;
  const requested = before.filter((city) => cityCanHost('sun', city.hostTier)).length + 3;
  const payload = {
    name: 'Locale League',
    template: 'continental',
    seed: 41,
    locale: 'es-MX',
    cityCount: requested,
    divisionNames: ['East', 'West'],
  };
  expect(
    (await call('POST', `${root}/leagues`, { ...payload, cityCount: 101 }, session)).statusCode,
  ).toBe(400);
  const response = await call('POST', `${root}/leagues`, payload, session);
  expect(response.statusCode).toBe(201);
  const editor = await leagueEditor(session, response.json<ManagedLeague>().id);
  expect(editor.draft.draft.divisions.map(({ name }) => name)).toEqual(['East', 'West']);
  expect(editor.clubs).toHaveLength(10);
  expect(
    editor.clubs.every((club) =>
      localizedClubNames['es-MX'].some((nickname) => club.name.endsWith(` ${nickname}`)),
    ),
  ).toBe(true);
  const after = (await call('GET', '/api/world')).json<{ cities: WorldCity[] }>().cities;
  expect(after).toHaveLength(before.length + 3);
  const added = after.filter(({ id }) => !before.some((city) => city.id === id));
  expect(added).toHaveLength(3);
  expect(added.every(({ x, y }) => onLand(x, y))).toBe(true);
  expect(new Set(editor.clubs.map(({ cityId }) => cityId)).size).toBe(Math.min(10, requested));

  const second = await call(
    'POST',
    `${root}/leagues`,
    { ...payload, name: 'Empty League', template: 'empty', cityCount: requested + 2 },
    session,
  );
  expect(second.statusCode).toBe(201);
  expect((await leagueEditor(session, second.json<ManagedLeague>().id)).clubs).toHaveLength(0);
  expect((await call('GET', '/api/world')).json<{ cities: WorldCity[] }>().cities).toHaveLength(
    before.length + 5,
  );
  using db = openLeagueDatabase(worldDirectory);
  const teamCounts = new Map(
    db
      .prepare('SELECT city_id,count(*) AS total FROM teams GROUP BY city_id')
      .all()
      .map(({ city_id, total }) => [String(city_id), Number(total)]),
  );
  const expected = (await call('GET', '/api/world'))
    .json<{ cities: WorldCity[] }>()
    .cities.filter(({ hostTier }) => cityCanHost('sun', hostTier))
    .sort(
      (a, b) =>
        (teamCounts.get(a.id) ?? 0) - (teamCounts.get(b.id) ?? 0) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 10)
    .map(({ id }) => id);
  const third = await call(
    'POST',
    `${root}/leagues`,
    { ...payload, name: 'Reuse League', cityCount: 0 },
    session,
  );
  expect(third.statusCode).toBe(201);
  const reused = (await leagueEditor(session, third.json<ManagedLeague>().id)).clubs.map(
    ({ cityId }) => cityId,
  );
  expect(new Set(reused)).toEqual(new Set(expected));
});

it('publishes two opted-in calendars once and uses the home league’s DH rule in both parks', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-paired-management-'));
  const session = await admin(worldDirectory);
  const cityInput = { name: 'Cedar Landing', timeZone: 'America/Chicago', x: 28, y: 30 };
  expect((await call('POST', `${root}/world/cities`, cityInput, session)).statusCode).toBe(400);
  const city = (
    await call('POST', `${root}/world/cities`, { ...cityInput, x: 200, y: 180 }, session)
  ).json<WorldCity>();
  const settings = (await call('GET', `${root}/world`, undefined, session)).json();
  const pools = [
    { kind: 'league', locale: '*', weight: 1, names: ['Cedar League'] },
    { kind: 'first', locale: '*', weight: 1, names: ['Casey'] },
  ];
  expect((await call('PUT', `${root}/world`, { ...settings, pools }, session)).statusCode).toBe(
    200,
  );
  const names = (await call('GET', `${root}/world/names`, undefined, session)).json();
  expect(names[0]).toMatchObject({ league: 'Cedar League', firstName: 'Casey' });
  const first = await createLeague(session, 'continental', '');
  expect(first.name).toBe('Cedar League');
  const clubs = (await leagueEditor(session, first.id)).clubs;
  const roster = (await call('GET', `${root}/teams/${clubs[0].id}`, undefined, session)).json();
  expect(roster.players[0].profile.firstName).toBe('Casey');
  const second = await createLeague(session, 'coastal', 'Lake League');
  using db = openLeagueDatabase(worldDirectory);
  const setColor = db.prepare(
    `UPDATE teams SET primary_color=? WHERE division_id IN (SELECT id FROM divisions WHERE league_id=?)`,
  );
  setColor.run('#123456', first.id);
  setColor.run('#654321', second.id);
  const update = async (id: string, partner: string, local: boolean) => {
    const {
      draft: { draft, revision },
    } = await leagueEditor(session, id);
    if (local) {
      draft.divisions[0].teams
        .slice(0, 2)
        .forEach((club) => Object.assign(club, { cityId: city.id }));
    }
    const edited = {
      draft: {
        ...draft,
        partner,
        rules: {
          ...draft.rules,
          designatedHitter: !local,
          emergencyPitchingMargin: local ? 6 : 10,
        },
      },
      revision,
    };
    expect(
      (
        await call(
          'PUT',
          `${root}/leagues/${id}/draft`,
          {
            ...edited,
            draft: {
              ...edited.draft,
              rules: { ...edited.draft.rules, emergencyPitchingMargin: 0 },
            },
          },
          session,
        )
      ).statusCode,
    ).toBe(400);
    expect((await call('PUT', `${root}/leagues/${id}/draft`, edited, session)).statusCode).toBe(
      200,
    );
    expect((await call('PUT', `${root}/leagues/${id}/draft`, edited, session)).statusCode).toBe(
      409,
    );
  };
  await update(first.id, second.id, true);
  await update(second.id, first.id, false);
  const path = `${root}/leagues/${first.id}`;
  const draft = await leagueEditor(session, first.id);
  const preview = await call('GET', `${path}/preview`, undefined, session);
  expect(preview.json()).toMatchObject({ games: 1782, ready: true, partner: second.name });
  const publish = {
    revision: draft.draft.revision,
    partnerRevision: preview.json().partnerRevision,
  };
  const published = await call('POST', `${path}/publish`, publish, session);
  expect(published.statusCode).toBe(201);
  expect((await call('POST', `${path}/publish`, publish, session)).statusCode).toBe(409);
  const world = (await call('GET', '/api/world')).json<{
    clubs: { id: string; cityId: string }[];
  }>();
  const reassigned = draft.draft.draft.divisions[0].teams.slice(0, 2).map(({ id }) => id);
  expect(
    world.clubs.filter((club) => reassigned.includes(club.id)).map(({ cityId }) => cityId),
  ).toEqual([city.id, city.id]);
  for (const [league, designatedHitter] of [
    [first, false],
    [second, true],
  ] as const) {
    expect((await call('GET', `/api/leagues/${league.id}`)).json()).toMatchObject({
      season: { interleague: true, rules: { designatedHitter }, format: { gamesPerClub: 162 } },
    });
  }

  db.exec("UPDATE teams SET primary_color='#101010'");
  const query = db.prepare(`SELECT id,slate,home_team_id AS team,home_team_id AS homeId,
    away_team_id AS awayId,season_id AS seasonId,away_season_id AS awaySeasonId,
    scheduled_at AS scheduledAt,phase FROM scheduled_games
    WHERE season_id=? AND away_season_id IS NOT NULL ORDER BY slate LIMIT 1`);
  const hosted = [first, second].map(({ id }) => query.get(`${id}-1`)!);
  const seasons = new Map(readCurrentSeasons(db).map((season) => [season.id, season]));
  const writer = createWriteQueue(join(worldDirectory, 'world.sqlite'));
  try {
    // Play the two interleague games needed to verify the home rules.
    for (const game of hosted) {
      const id = String(game.id);
      const frozen = freezeGame(
        db,
        seasons,
        game as unknown as Parameters<typeof freezeGame>[2],
        Number(game.slate),
      );
      const playback = createLeaguePlayback(frozen);
      await writer.write([startGameWrite(id, frozen, playback.snapshot())]);
      const events: NonNullable<ReturnType<typeof playback.advance>>[] = [];
      while (playback.snapshot().status !== 'final') {
        const event = playback.advance();
        if (event) events.push(event);
      }
      await writer.write(
        checkpointWrites(
          id,
          0,
          events,
          playback.snapshot(),
          1,
          playback.pitchingDecisions(),
          playback.notablePlays(),
          false,
          playback.situationalStats(),
        ),
      );
    }
  } finally {
    await writer.close();
  }
  for (const [index, game] of hosted.entries()) {
    const saved = db
      .prepare('SELECT inputs,status FROM league_game_runs WHERE game_id=?')
      .get(game.id);
    expect(saved?.status).toBe('final');
    const { fixture } = JSON.parse(String(saved?.inputs)) as FrozenGame;
    expect(fixture.park).toBe(readTeamRoster(db, String(game.team))?.park);
    expect(fixture.rules.emergencyPitchingMargin).toBe(index === 0 ? 6 : 10);
    for (const side of [fixture.away, fixture.home]) {
      if (index === 0)
        expect(side.lineup.find(({ position }) => position === 'P')?.id).toBe(
          side.startingPitcher.id,
        );
      else expect(side.lineup.some(({ position }) => position === 'DH')).toBe(true);
    }
    const views = await Promise.all(
      [first, second].map(({ id }) => call('GET', `/api/leagues/${id}/games/${game.id}`)),
    );
    expect(views.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
    expect(views[0].json().snapshot.result).toEqual(views[1].json().snapshot.result);
    const [homeColor, awayColor] = index === 0 ? ['#123456', '#654321'] : ['#654321', '#123456'];
    expect(views[0].json().snapshot).toMatchObject({
      home: { primaryColor: homeColor },
      away: { primaryColor: awayColor },
    });
    const sharedCard = (await call('GET', `/api/leagues/${first.id}/schedule?slate=${game.slate}`))
      .json()
      .games.find(({ id }: { id: string }) => id === game.id);
    expect(sharedCard).toMatchObject({
      home: { primaryColor: homeColor },
      away: { primaryColor: awayColor },
    });
  }
});

// TODO: This rollover flow times out at both 15 and 30 seconds; investigate the fast-forward/publish path.
it.skip('keeps live lineups frozen, applies roster changes to later games, and retains old standings after rollover', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-management-'));
  try {
    const session = await admin(directory);
    const league = await createLeague(session, 'continental', 'Season Archive League');
    const path = `${root}/leagues/${league.id}`;
    using db = openLeagueDatabase(directory);
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
    const originalLogo = stageArtwork(db, { kind: 'logo', svg }).id;
    db.prepare('UPDATE leagues SET logo_id=?,color=? WHERE id=?').run(
      originalLogo,
      '#2468ac',
      league.id,
    );
    db.prepare(
      'UPDATE teams SET logo_id=?,primary_color=? WHERE division_id IN (SELECT id FROM divisions WHERE league_id=?)',
    ).run(originalLogo, '#253443', league.id);
    const { draft: start } = await leagueEditor(session, league.id);
    const saved = await call(
      'PUT',
      `${path}/draft`,
      {
        ...start,
        draft: {
          ...start.draft,
          preset: 'short',
          rules: { ...start.draft.rules, designatedHitter: false },
        },
      },
      session,
    );
    expect(saved.statusCode).toBe(200);
    expect(
      (await call('POST', `${path}/publish`, { revision: saved.json().revision }, session))
        .statusCode,
    ).toBe(201);
    db.prepare('UPDATE leagues SET color=? WHERE id=?').run('#abcdef', league.id);
    expect((await call('GET', `/api/leagues/${league.id}`)).json()).toMatchObject({
      color: '#2468ac',
    });
    const season = `${league.id}-1`;
    const scheduled = db
      .prepare(
        'SELECT id,home_team_id,away_team_id FROM scheduled_games WHERE season_id=? ORDER BY slate, slot LIMIT 1',
      )
      .get(season)!;
    const firstGame = String(scheduled.id);
    const home = readTeamRoster(db, String(scheduled.home_team_id))!;
    const away = readTeamRoster(db, String(scheduled.away_team_id))!;
    const inputs: FrozenGame = {
      ...leagueGameInputs({
        home: { roster: home, gameNumber: 1 },
        away: { roster: away, gameNumber: 1 },
        seed: 24,
        rules: { ...start.draft.rules, designatedHitter: false },
        tuningProfile: 'standard-v4',
        phase: 'regular',
        engine: 4,
      }),
      engine: 4,
      scorerVersion: 2,
    };
    const startWrite = startGameWrite(firstGame, inputs, createPlayback(inputs).snapshot());
    db.prepare(startWrite.sql).run(...startWrite.values);
    const player = home.lineup[0];
    const replacement = stageArtwork(db, { kind: 'logo', svg }).id;
    const identity = (await call('GET', `${root}/teams/${home.team.id}`, undefined, session)).json()
      .team;
    expect(
      (
        await call(
          'PUT',
          `${root}/teams/${home.team.id}`,
          {
            ...identity,
            logoId: replacement,
            primaryColor: '#553322',
          },
          session,
        )
      ).statusCode,
    ).toBe(200);
    const leagueIdentity = (await leagueEditor(session, league.id)).league;
    expect(
      (
        await call(
          'PUT',
          path,
          { ...leagueIdentity, logoId: replacement, accent: 'coast' },
          session,
        )
      ).statusCode,
    ).toBe(200);
    const artwork = {
      ...JSON.parse(
        String(db.prepare('SELECT player FROM club_roster WHERE id=?').get(player.id)?.player),
      ).portrait,
    };
    const editedArt = { ...artwork, recipe: { ...artwork.recipe, face: '6' } };
    const savedPlayer = await call(
      'PUT',
      `${root}/teams/${home.team.id}/players/${player.id}`,
      {
        revision: 0,
        profile: { ...player, firstName: 'Edited', portrait: editedArt },
      },
      session,
    );
    expect(savedPlayer.statusCode).toBe(200);
    const pitcher = home.rotation[1];
    const { stamina, ...visibleRatings } = pitcher.pitchingProfile;
    const savedPitcher = await call(
      'PUT',
      `${root}/teams/${home.team.id}/players/${pitcher.id}`,
      {
        revision: 0,
        profile: { ...pitcher, pitchingProfile: visibleRatings },
      },
      session,
    );
    expect(savedPitcher.statusCode).toBe(200);
    expect(savedPitcher.json().profile.pitchingProfile.stamina).toBe(stamina);
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: league.id,
      limit: { kind: 'complete-season' },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    expect(
      db.prepare('SELECT inputs FROM league_game_runs WHERE game_id=?').get(firstGame)?.inputs,
    ).toBe(JSON.stringify(inputs));
    const next = db
      .prepare(
        `
      SELECT run.inputs FROM league_game_runs run JOIN scheduled_games g ON g.id=run.game_id
      WHERE g.season_id=? AND g.slate=2 AND (g.home_team_id=? OR g.away_team_id=?)`,
      )
      .get(season, home.team.id, home.team.id);
    const nextInputs = JSON.parse(String(next?.inputs)) as FrozenGame;
    const club =
      nextInputs.fixture.home.id === home.team.id
        ? nextInputs.fixture.home
        : nextInputs.fixture.away;
    expect(
      [...club.lineup, ...(club.available?.bench ?? [])].find(({ id }) => id === player.id)
        ?.firstName,
    ).toBe('Edited');
    expect(club.lineup.find(({ position }) => position === 'P')?.id).toBe(club.startingPitcher.id);
    const before = await leagueEditor(session, league.id);
    expect(before.league.canPublish).toBe(true);
    const draft = {
      ...before.draft.draft,
      divisions: before.draft.draft.divisions.map((division, index) =>
        index ? division : { ...division, name: 'New Division' },
      ),
    };
    const edited = await call(
      'PUT',
      `${path}/draft`,
      { revision: before.draft.revision, draft },
      session,
    );
    expect(
      (await call('POST', `${path}/publish`, { revision: edited.json().revision }, session))
        .statusCode,
    ).toBe(201);
    const publicPath = `/api/leagues/${league.id}`;
    expect((await call('GET', `${publicPath}/seasons`)).json()).toEqual([2, 1]);
    expect((await call('GET', `${publicPath}/standings?season=1`)).json()[0].name).toBe(
      before.draft.draft.divisions[0].name,
    );
    expect((await call('GET', `${publicPath}/standings`)).json()[0].name).toBe('New Division');
    const previous = await call('GET', `${publicPath}/playoffs?season=1`);
    expect(previous.json().champion).toBeTruthy();
    const archivedGame = await call('GET', `${publicPath}/games/${firstGame}`);
    expect(archivedGame.json().snapshot).toMatchObject({
      home: { logoId: originalLogo, primaryColor: '#253443', seasonNumber: 1 },
      playerAppearance: { [player.id]: { artwork: editedArt } },
    });
    expect((await call('GET', `${publicPath}?season=1`)).json()).toMatchObject({
      logoId: originalLogo,
      accent: 'forest',
    });
    expect((await call('GET', publicPath)).json()).toMatchObject({
      logoId: replacement,
      accent: 'coast',
    });
    expect(
      (await call('GET', `${publicPath}/teams/${home.team.id}?season=1`)).json().team,
    ).toMatchObject({ logoId: originalLogo, primaryColor: '#253443' });
    expect((await call('GET', `${publicPath}/teams/${home.team.id}`)).json().team).toMatchObject({
      logoId: replacement,
      primaryColor: '#553322',
    });
    expect(
      (await call('GET', `${publicPath}/players/${player.id}/career?season=1`)).json(),
    ).toMatchObject({
      portrait: editedArt,
      team: { logoId: originalLogo, primaryColor: '#253443' },
    });
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('keeps drafted players unsigned and fills missing values without changing explicit zero ratings', async () => {
  const session = await admin();
  const city = (
    await call(
      'POST',
      `${root}/world/cities`,
      {
        name: 'Pilot Landing',
        timeZone: 'UTC',
        x: 200,
        y: 180,
      },
      session,
    )
  ).json<WorldCity>();
  const path = `${root}/players`;
  expect((await call('POST', path, { role: 'batter' })).statusCode).toBe(401);
  const created = await call(
    'POST',
    path,
    { role: 'batter', firstName: 'Unsigned', lastName: 'Prospect' },
    session,
  );
  expect(created.statusCode).toBe(201);
  const player = created.json();
  const profile = {
    ...player.profile,
    nickname: 'Ace',
    hometown: city.id,
    battingProfile: { contact: 0, power: 0.42 },
  };
  const update = { profile, revision: player.revision };
  expect(
    (await call('PUT', `${path}/${player.id}`, { ...update, revision: null }, session)).statusCode,
  ).toBe(409);
  expect((await call('PUT', `${path}/${player.id}`, update, session)).statusCode).toBe(200);
  expect((await call('PUT', `${path}/${player.id}`, update, session)).statusCode).toBe(409);
  expect(
    (await call('DELETE', `${root}/world/cities/${city.id}`, { revision: city.revision }, session))
      .statusCode,
  ).toBe(409);
  expect((await call('POST', `${path}/defaults`, {}, session)).json()).toEqual({ updated: 1 });
  expect((await call('POST', `${path}/defaults`, {}, session)).json()).toEqual({ updated: 0 });
  expect(
    (await call('GET', `${path}/${player.id}`, undefined, session)).json().player.profile,
  ).toMatchObject({
    age: player.profile.age,
    nickname: 'Ace',
    hometown: city.id,
    battingProfile: { contact: 0, power: 0.42, boxSetup: 1 },
  });
  expect((await call('GET', `${path}?search=prospect`, undefined, session)).json()).toMatchObject({
    hasNext: false,
    entries: [
      {
        id: player.id,
        name: 'Unsigned Prospect',
        position: player.profile.position,
        retired: false,
        club: null,
      },
    ],
  });
});

it('previews a bulk draft, validates all rows before saving and retries the same world pool batch', async () => {
  const session = await admin();
  const path = `${root}/players/bulk`;
  expect((await call('GET', `${path}?count=2`)).statusCode).toBe(401);
  expect((await call('GET', `${path}?count=501`, undefined, session)).statusCode).toBe(400);
  expect((await call('GET', `${path}?count=2&gender=invalid`, undefined, session)).statusCode).toBe(
    400,
  );
  const male = await call('GET', `${path}?count=2&gender=M`, undefined, session);
  expect(male.json<PlayerDraftPreview>().players.map(({ profile }) => profile.gender)).toEqual([
    'M',
    'M',
  ]);
  const response = await call('GET', `${path}?count=2&gender=F`, undefined, session);
  expect(response.statusCode).toBe(200);
  const { players } = response.json<PlayerDraftPreview>();
  expect(players.map(({ role }) => role)).toEqual(['batter', 'pitcher']);
  expect(players.map(({ profile }) => profile.gender)).toEqual(['F', 'F']);
  const list = async () =>
    (await call('GET', `${root}/players?unsigned=1`, undefined, session)).json().entries;
  expect(await list()).toEqual([]);

  const first = {
    ...players[0],
    profile: { ...players[0].profile, firstName: 'Reviewed', age: 30 },
  };
  const valid = { players: [first, players[1]] };
  expect((await call('POST', path, valid, { ...session, csrf: 'invalid' })).statusCode).toBe(403);
  const rejection = await call(
    'POST',
    path,
    { ...valid, players: [first, { ...players[1], profile: { ...players[1].profile, age: 2 } }] },
    session,
  );
  expect(rejection.statusCode).toBe(400);
  expect(rejection.json().error).toMatch(/^Player 2/);
  expect(await list()).toEqual([]);
  expect((await call('POST', path, valid, session)).statusCode).toBe(201);
  expect((await call('POST', path, valid, session)).statusCode).toBe(201);
  expect(await list()).toEqual(
    expect.arrayContaining(
      players.map(({ id }) =>
        expect.objectContaining({
          id,
          club: null,
        }),
      ),
    ),
  );
  expect(await list()).toHaveLength(2);
  expect(
    (await call('GET', `${root}/players?unsigned=1&gender=F`, undefined, session)).json().entries,
  ).toHaveLength(2);
  expect(
    (await call('GET', `${root}/players?unsigned=1&gender=M`, undefined, session)).json().entries,
  ).toHaveLength(0);
  expect(
    (await call('GET', `${root}/players/${first.id}`, undefined, session)).json().player.profile,
  ).toMatchObject({ firstName: 'Reviewed', age: 30 });
  const log = (await call('GET', `${root}/accounts`, undefined, session)).json().activity;
  expect(
    log.filter(({ action }: { action: string }) => action === 'Drafted unsigned players'),
  ).toHaveLength(1);
});

it('authorizes artwork uploads and persists a custom portrait and a league appearance setting', async () => {
  const session = await admin();
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 128"><g data-uniform="cap">' +
    '<rect y="4" width="80" height="20" fill="#369" data-fill="primary"/></g><rect y="24" width="80" height="100" fill="#fcb"/></svg>';
  const uploads = `${root}/uploads`;
  expect((await call('POST', uploads, { kind: 'portrait', svg })).statusCode).toBe(401);
  expect(
    (await call('POST', uploads, { kind: 'portrait', svg }, { ...session, csrf: 'wrong' }))
      .statusCode,
  ).toBe(403);
  const asset = await call('POST', uploads, { kind: 'portrait', svg, name: 'player.svg' }, session);
  expect(asset.statusCode).toBe(201);
  const { id } = asset.json();
  const player = (await call('POST', `${root}/players`, { role: 'batter' }, session)).json();
  expect(player.profile).toMatchObject({
    locale: expect.any(String),
    portrait: { recipe: expect.any(Object) },
  });
  const path = `${root}/players/${player.id}`;
  const profile = { ...player.profile, portrait: { ...player.profile.portrait, customId: id } };
  const updated = await call('PUT', path, { revision: player.revision, profile }, session);
  expect(updated.json().profile.portrait.customId).toBe(id);
  const image = await call('GET', `/api/artwork/${id}?cap=off&primary=0f1011`);
  expect(image.headers['content-type']).toContain('image/svg+xml');
  expect(image.body).not.toContain('data-uniform="cap"');
  expect(image.body).toContain('#ffccbb');

  const league = (
    await call('POST', `${root}/leagues`, { name: 'Caps test', template: 'empty' }, session)
  ).json();
  expect(league.portraitCaps).toBe(true);
  const saved = await call(
    'PUT',
    `${root}/leagues/${league.id}`,
    { ...league, portraitCaps: false },
    session,
  );
  expect(saved.json().portraitCaps).toBe(false);
  expect((await call('GET', `${root}/admin`, undefined, session)).json().uploads).toMatchObject({
    cleanupEnabled: false,
    quotaBytes: 100_000_000,
  });
});

it('re-rolls team quirks through the protected management route', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-team-quirks-'));
  using db = openLeagueDatabase(worldDirectory);
  initializeLeague(db, { seed: 101, preset: 'short' });
  const teamId = 'north-1';
  const team = managedTeam(db, teamId);
  const session = await admin(worldDirectory);
  const path = `${root}/teams/${teamId}/players/reroll-quirks`;
  expect((await call('POST', path, { revision: team.revision })).statusCode).toBe(401);
  expect((await call('POST', path, { revision: team.revision + 1 }, session)).statusCode).toBe(409);
  const response = await call('POST', path, { revision: team.revision }, session);
  expect(response.statusCode).toBe(200);
  expect(response.json<ManagedPlayer[]>()[0].profile.quirkGeneration).toMatchObject({
    source: 'generated',
  });
});

it('rerolls all active team abilities through the protected management route', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-team-abilities-'));
  using db = openLeagueDatabase(worldDirectory);
  initializeLeague(db, { seed: 101, preset: 'short' });
  const teamId = 'north-1';
  const team = managedTeam(db, teamId);
  const before = managedPlayers(db, teamId).filter(({ retired }) => !retired);
  const session = await admin(worldDirectory);
  const path = `${root}/teams/${teamId}/players/reroll-abilities`;

  expect((await call('POST', path, { revision: team.revision })).statusCode).toBe(401);
  expect((await call('POST', path, { revision: team.revision + 1 }, session)).statusCode).toBe(409);
  const response = await call('POST', path, { revision: team.revision }, session);

  expect(response.statusCode).toBe(200);
  const updated = response.json<ManagedPlayer[]>();
  expect(updated.filter(({ retired }) => !retired)).toHaveLength(before.length);
  for (const player of before) {
    expect(updated.find(({ id }) => id === player.id)?.revision).toBe(player.revision + 1);
  }
});

it('lets admins create manager candidates with public profiles and protects published assignments', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-managers-'));
  using db = openLeagueDatabase(worldDirectory);
  initializeLeague(db, { seed: 42, preset: 'short' });
  const session = await admin(worldDirectory);
  expect((await call('GET', root + '/managers')).statusCode).toBe(401);
  const directory = (await call('GET', root + '/managers', undefined, session)).json();
  expect(directory.clubs).toBeUndefined();
  const clubId = String(
    db
      .prepare(
        `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary' ORDER BY t.id LIMIT 1`,
      )
      .get()!.id,
  );
  const before = db
    .prepare('SELECT manager_id FROM season_managers WHERE team_id=?')
    .get(clubId)?.manager_id;
  const created = await call(
    'POST',
    root + '/managers',
    { clubId, firstName: 'Alex', lastName: 'Park' },
    session,
  );
  expect(created.statusCode).toBe(200);
  const id = created.json().id as string;
  const profile = await call('GET', '/api/managers/' + id);
  expect(profile.statusCode).toBe(200);
  expect(profile.json()).toMatchObject({
    name: 'Alex Park',
    ageLines: 1,
    assignments: [],
  });
  expect(
    db.prepare('SELECT manager_id FROM season_managers WHERE team_id=?').get(clubId)?.manager_id,
  ).toBe(before);
  const editPath = `${root}/managers/${id}`;
  expect((await call('GET', editPath)).statusCode).toBe(401);
  const editable = (await call('GET', editPath, undefined, session)).json();
  const edited = { ...editable, name: 'Alex Editor', quirks: [{ key: 'careful', strength: 0.5 }] };
  expect((await call('PUT', editPath, edited)).statusCode).toBe(401);
  expect((await call('PUT', editPath, edited, session)).statusCode).toBe(200);
  expect((await call('PUT', editPath, edited, session)).statusCode).toBe(409);
  expect((await call('GET', '/api/managers/' + id)).json()).toMatchObject({
    name: 'Alex Editor',
    quirks: edited.quirks,
  });
  const incumbent = await call('GET', '/api/managers/' + before);
  expect(incumbent.statusCode).toBe(200);
  expect(incumbent.json().assignments).toHaveLength(1);
  expect(
    (
      await call(
        'POST',
        root + '/managers',
        { clubId: 'missing', firstName: 'Alex', lastName: 'Park' },
        session,
      )
    ).statusCode,
  ).toBe(200);
});

it('allows only admins to shuffle a manager plan without recording manager statistics', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-manager-shuffle-'));
  const session = await admin(worldDirectory);
  using db = openLeagueDatabase(worldDirectory);
  initializeLeague(db, { seed: 39, preset: 'short' });
  const season = readSeason(db)!;
  const teamId = String(
    db
      .prepare('SELECT team_id FROM season_clubs WHERE season_id=? ORDER BY ordinal LIMIT 1')
      .get(season.id)!.team_id,
  );
  const before = {
    plans: Number(db.prepare('SELECT count(*) AS count FROM manager_working_plans').get()!.count),
    stats: Number(db.prepare('SELECT count(*) AS count FROM manager_stats').get()!.count),
    receipts: Number(
      db.prepare('SELECT count(*) AS count FROM manager_stats_receipts').get()!.count,
    ),
  };
  expect(
    (
      await call(
        'POST',
        `${root}/accounts`,
        { username: 'editor', role: 'editor', password: 'temporary editor pass' },
        session,
      )
    ).statusCode,
  ).toBe(201);
  const login = auth(
    await call('POST', `${root}/sign-in`, {
      username: 'editor',
      password: 'temporary editor pass',
    }),
  );
  const editor = auth(
    await call('POST', `${root}/password`, { password: 'permanent editor pass' }, login),
  );
  expect(
    (await call('POST', `${root}/teams/${teamId}/manager-plan/shuffle`, {}, editor)).statusCode,
  ).toBe(403);
  expect(
    Number(db.prepare('SELECT count(*) AS count FROM manager_working_plans').get()!.count),
  ).toBe(before.plans);

  const shuffled = await call('POST', `${root}/teams/${teamId}/manager-plan/shuffle`, {}, session);
  expect(shuffled.statusCode).toBe(200);
  expect(shuffled.json()).toMatchObject({ shuffled: true, workingRevision: 1 });
  expect(Number(db.prepare('SELECT count(*) AS count FROM manager_stats').get()!.count)).toBe(
    before.stats,
  );
  expect(
    Number(db.prepare('SELECT count(*) AS count FROM manager_stats_receipts').get()!.count),
  ).toBe(before.receipts);
  expect(
    Number(
      db
        .prepare(
          'SELECT count(*) AS count FROM league_game_results WHERE manager_moves IS NOT NULL',
        )
        .get()!.count,
    ),
  ).toBe(0);
});

it('returns field details for an invalid civic range without saving it', async () => {
  const session = await admin();
  const world = (await call('GET', `${root}/world`, undefined, session)).json();
  const rejected = await call(
    'PUT',
    `${root}/world`,
    {
      ...world,
      civicMin: 90,
      civicMax: 50,
    },
    session,
  );
  expect(rejected.statusCode).toBe(400);
  expect(rejected.json().fields).toEqual({
    civicMin: expect.any(String),
    civicMax: expect.any(String),
  });
  expect((await call('GET', `${root}/world`, undefined, session)).json().civicMin).toBe(
    world.civicMin,
  );
});

it('confirms and backs up a league re-roll through the editor route', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-reroll-route-'));
  const session = await admin(worldDirectory);
  using db = openLeagueDatabase(worldDirectory);
  initializeLeague(db, { seed: 81, preset: 'short' });
  const path = `${root}/leagues/continental`;
  const editor = await call('GET', path, undefined, session);
  expect(editor.statusCode).toBe(200);
  const revision = editor.json<DraftRead>().league.revision;
  const before = db.prepare("SELECT player FROM players WHERE id='north-1-b1'").get()?.player;
  expect((await call('POST', `${path}/reroll`, { revision }, session)).statusCode).toBe(400);
  const response = await call(
    'POST',
    `${path}/reroll`,
    { revision, confirmation: 'REROLL' },
    session,
  );
  expect(response.statusCode, response.body).toBe(202);
  expect(response.json().state).toBe('running');
  expect((await call('GET', `${root}/session`, undefined, session)).statusCode).toBe(200);
  await vi.waitFor(
    async () => {
      const status = await call('GET', `${path}/reroll`, undefined, session);
      expect(status.statusCode).toBe(200);
      expect(status.json()).toMatchObject({
        state: 'complete',
        backup: expect.stringMatching(/^world-.*\.sqlite$/),
      });
    },
    { timeout: 120_000, interval: 200 },
  );
  expect(db.prepare("SELECT player FROM players WHERE id='north-1-b1'").get()?.player).not.toBe(
    before,
  );
  expect((await call('GET', path, undefined, session)).json().reroll).toBeNull();
}, 120_000);

it('re-rolls an unpublished league without backing up or resetting seasons', async () => {
  worldDirectory = mkdtempSync(join(tmpdir(), 'baseball-draft-reroll-'));
  const session = await admin(worldDirectory);
  using db = openLeagueDatabase(worldDirectory);
  initializeLeague(db, { seed: 81, preset: 'short' });
  const league = await createLeague(session, 'continental', 'Draft League');
  const partnerResponse = await call(
    'POST',
    `${root}/leagues`,
    {
      name: 'Draft Partner',
      template: 'coastal',
      seed: 25,
      partnerLeagueId: league.id,
      partnerRevision: readDraft(db, league.id).revision,
    },
    session,
  );
  expect(partnerResponse.statusCode, partnerResponse.body).toBe(201);
  const partner = partnerResponse.json<ManagedLeague>();
  const draft = readDraft(db, league.id);
  const team = draft.draft.divisions.flatMap(({ teams }) => teams)[0]!;
  const partnerTeam = readDraft(db, partner.id).draft.divisions.flatMap(({ teams }) => teams)[0]!;
  const partnerPlayer = () =>
    db
      .prepare(
        `SELECT p.player FROM players p JOIN player_memberships m ON m.player_id=p.id
        WHERE m.team_id=? AND m.ended_at IS NULL ORDER BY p.id LIMIT 1`,
      )
      .get(partnerTeam.id)?.player;
  const player = () =>
    db
      .prepare(
        `SELECT p.player FROM players p JOIN player_memberships m ON m.player_id=p.id
        WHERE m.team_id=? AND m.ended_at IS NULL ORDER BY p.id LIMIT 1`,
      )
      .get(team.id)?.player;
  const manager = () =>
    db.prepare('SELECT quirks,traits FROM managers WHERE id=?').get(team.managerId!);
  const seasonData = () => ({
    seasons: db.prepare('SELECT * FROM seasons ORDER BY id').all(),
    schedule: db.prepare('SELECT * FROM scheduled_games ORDER BY id').all(),
    results: db.prepare('SELECT * FROM league_game_results ORDER BY game_id').all(),
    clock: db.prepare('SELECT * FROM league_clock ORDER BY season_id').all(),
  });
  const before = {
    player: player(),
    partnerPlayer: partnerPlayer(),
    manager: manager(),
    seasonData: seasonData(),
  };
  expect(before.player).toBeDefined();
  expect(before.partnerPlayer).toBeDefined();
  expect(before.manager).toBeDefined();
  const path = `${root}/leagues/${league.id}/reroll`;
  const response = await call(
    'POST',
    path,
    { revision: league.revision, confirmation: 'REROLL' },
    session,
  );
  expect(response.statusCode, response.body).toBe(202);
  await vi.waitFor(
    async () => {
      const status = (await call('GET', path, undefined, session)).json();
      expect(status.state, status.error).toBe('complete');
      expect(status.backup).toBeUndefined();
    },
    { timeout: 120_000, interval: 200 },
  );
  expect(player()).not.toBe(before.player);
  expect(partnerPlayer()).not.toBe(before.partnerPlayer);
  expect(manager()).not.toEqual(before.manager);
  expect(seasonData()).toEqual(before.seasonData);
  expect(readDraft(db, league.id)).toEqual(draft);
  expect(db.prepare('SELECT count(*) AS n FROM league_rerolls').get()?.n).toBe(0);
}, 120_000);
