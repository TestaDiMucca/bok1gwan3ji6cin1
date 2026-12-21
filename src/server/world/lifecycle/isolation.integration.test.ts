import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { setTimeout as sleep } from 'node:timers/promises';
import { acquireWorldLease } from '#server/infrastructure/storage/world/world-lease';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createSession, currentSession } from '#server/application/management/accounts';
import {
  addCatalogWorld,
  ensureDefaultWorld,
  openWorldCatalog,
  worldDirectory,
} from './catalog.ts';
import { openInstallation } from './installation.ts';

it('isolates colliding identities, artwork, editor grants and exhibition runtimes while preserving default aliases', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-world-isolation-'));
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    const first = openLeagueDatabase(directory);
    initializeLeague(first, { seed: 81, preset: 'short' });
    first.exec(`INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES
      ('admin','host','hash','admin',0),('editor','editor','hash','editor',0)`);
    const token = (id: string) =>
      createSession(first, { id } as Parameters<typeof createSession>[1]);
    const adminToken = token('admin');
    const editorToken = token('editor');
    const adminCsrf = currentSession(first, adminToken)!.csrf;
    const editorCsrf = currentSession(first, editorToken)!.csrf;
    const catalog = openWorldCatalog(directory);
    ensureDefaultWorld(catalog, first);
    const secondWorld = addCatalogWorld(catalog, 'Second World', 92);
    const other = openLeagueDatabase(worldDirectory(directory, secondWorld));
    initializeLeague(other, { seed: 92, preset: 'short' });
    other.exec("UPDATE world_settings SET name='Second World'");
    for (const [db, color] of [
      [first, '#123456'],
      [other, '#abcdef'],
    ] as const)
      db.prepare(
        "INSERT INTO artwork(id,kind,svg,name,colors,bytes) VALUES('same-art','logo',?,'same.svg','[]',100)",
      ).run(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/></svg>`,
      );
    first.close();
    other.close();
    catalog.close();
    app = buildApp({ dataDirectory: directory, exhibitionPitchMs: 60000 });
    const prefix = `/api/worlds/${secondWorld.id}`;
    const headers = (value: string, csrf: string) => ({
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      cookie: `baseball_session=${value}`,
      'x-csrf-token': csrf,
    });
    expect((await app.inject(`${prefix}/world`)).json().name).toBe('Second World');
    expect((await app.inject('/api/worlds/default/world')).json()).toEqual(
      (await app.inject('/api/world')).json(),
    );
    expect((await app.inject('/api/worlds/missing/world')).statusCode).toBe(404);
    expect((await app.inject('/api/artwork/same-art')).body).toContain('#123456');
    expect((await app.inject(`${prefix}/artwork/same-art`)).body).toContain('#abcdef');
    const editor = headers(editorToken, editorCsrf);
    expect(
      (await app.inject({ url: `${prefix}/manage/session`, headers: editor })).json().canEditWorld,
    ).toBe(false);
    expect(
      (await app.inject({ url: `${prefix}/manage/leagues`, headers: editor })).statusCode,
    ).toBe(403);
    expect((await app.inject({ url: '/api/manage/leagues', headers: editor })).statusCode).toBe(
      200,
    );
    const playerPath = '/manage/teams/north-1/players/north-1-b1';
    const current = (await app.inject({ url: `/api${playerPath}`, headers: editor })).json().player;
    const secondName = (await app.inject(`${prefix}/players/north-1-b1/card`)).json().name;
    const profile = { ...current.profile, firstName: 'First', lastName: 'World Only' };
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/api/worlds/default${playerPath}`,
          headers: editor,
          payload: { revision: current.revision, profile },
        })
      ).statusCode,
    ).toBe(200);
    expect((await app.inject('/api/players/north-1-b1/card')).json().name).toBe('First World Only');
    expect((await app.inject(`${prefix}/players/north-1-b1/card`)).json().name).toBe(secondName);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `${prefix}${playerPath}`,
          headers: editor,
          payload: { revision: 0, profile },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          url: `${prefix}/manage/leagues`,
          headers: headers(adminToken, adminCsrf),
        })
      ).statusCode,
    ).toBe(200);
    expect((await app.inject({ url: '/api/exhibition/start', method: 'POST' })).statusCode).toBe(
      200,
    );
    const legacy = (await app.inject('/api/exhibition')).json();
    const scoped = (await app.inject('/api/worlds/default/exhibition')).json();
    expect(scoped.snapshot.status).toBe('playing');
    expect(scoped.cursor).toBe(legacy.cursor);
    expect((await app.inject(`${prefix}/exhibition`)).json().snapshot.status).toBe('waiting');
    expect((await app.inject('/api/worlds')).json()).toHaveLength(2);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `${prefix}/manage/accounts/editor`,
          headers: headers(adminToken, adminCsrf),
          payload: { revision: 0, role: 'editor', disabled: true },
        })
      ).statusCode,
    ).toBe(200);
    expect((await app.inject({ url: '/api/manage/leagues', headers: editor })).statusCode).toBe(
      401,
    );
    await app.close();
    app = undefined;
    const reopened = openInstallation(directory);
    expect(
      reopened.worlds[0]!.database.prepare(
        "SELECT player ->> '$.name' AS name FROM players WHERE id='north-1-b1'",
      ).get()?.name,
    ).toBe('First World Only');
    expect(
      reopened.worlds[1]!.database.prepare(
        "SELECT player ->> '$.name' AS name FROM players WHERE id='north-1-b1'",
      ).get()?.name,
    ).not.toBe('First World Only');
    expect(reopened.catalog.prepare('SELECT count(*) AS total FROM accounts').get()?.total).toBe(2);
    reopened.close();
  } finally {
    await app?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

function preparePair(directory: string) {
  using first = openLeagueDatabase(directory);
  initializeLeague(first, { seed: 31, preset: 'short' });
  using catalog = openWorldCatalog(directory);
  ensureDefaultWorld(catalog, first);
  const world = addCatalogWorld(catalog, 'Another World', 32);
  const secondDirectory = worldDirectory(directory, world)!;
  using second = openLeagueDatabase(secondDirectory);
  initializeLeague(second, { seed: 32, preset: 'short' });
  second.prepare('UPDATE world_settings SET name=?').run(world.name);
  return { id: world.id, directory: secondDirectory };
}

it('restores both worker-owned frozen games after restart without duplicating the default runner', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-world-workers-'));
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    const second = preparePair(directory);
    const options = {
      dataDirectory: directory,
      leaguePacing: {
        pitchMs: 0,
        slatePauseMs: 0,
        now: () => 0,
        wait: (ms: number, signal: AbortSignal) => sleep(Math.min(ms, 2), undefined, { signal }),
      },
    };
    app = buildApp(options);
    await app.ready();
    const game = '/league/games/continental-1-regular-1-1';
    const current = async (base: string) => (await app!.inject(`${base}${game}`)).json();
    await vi.waitFor(
      async () => {
        expect((await current('/api')).snapshot?.status).toBe('playing');
        expect((await current(`/api/worlds/${second.id}`)).snapshot?.status).toBe('playing');
      },
      { timeout: 5000, interval: 20 },
    );
    const firstName = (await current('/api')).snapshot.away.lineup[0].name;
    const secondName = (await current(`/api/worlds/${second.id}`)).snapshot.away.lineup[0].name;
    expect(firstName).not.toBe(secondName);
    await app.close();
    app = undefined;
    const frozen = (location: string) => {
      using db = openLeagueDatabase(location);
      return db
        .prepare('SELECT game_id,inputs,cursor FROM league_game_runs ORDER BY game_id')
        .all();
    };
    const before = [frozen(directory), frozen(second.directory)];
    app = buildApp(options);
    await app.ready();
    expect((await current('/api')).snapshot.away.lineup[0].name).toBe(firstName);
    expect((await current(`/api/worlds/${second.id}`)).snapshot.away.lineup[0].name).toBe(
      secondName,
    );
    await app.close();
    app = undefined;
    for (const [index, location] of [directory, second.directory].entries()) {
      const restored = frozen(location);
      for (const previous of before[index]!) {
        const current = restored.find((row) => row.game_id === previous.game_id);
        expect(current?.inputs === previous.inputs).toBe(true);
        expect(Number(current?.cursor)).toBeGreaterThanOrEqual(Number(previous.cursor));
      }
    }
  } finally {
    await app?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('releases earlier runtimes and leases if a later world fails during startup', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-world-startup-'));
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    const second = preparePair(directory);
    {
      using db = openLeagueDatabase(second.directory);
      db.exec('DROP TABLE playback_settings');
    }
    app = buildApp({ dataDirectory: directory, leaguePacing: { pitchMs: 0, slatePauseMs: 1000 } });
    await expect(app.ready()).rejects.toThrow('playback_settings');
    await app.close();
    app = undefined;
    using rootLease = acquireWorldLease(directory);
    using otherLease = acquireWorldLease(second.directory);
    expect(rootLease.directory).toBeTruthy();
    expect(otherLease.directory).toBeTruthy();
  } finally {
    await app?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('keeps another world running through pause, restart, constant-delay resume and active-world deletion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-world-lifecycle-'));
  const second = preparePair(directory);
  using source = openLeagueDatabase(directory);
  source.exec(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('lifecycle-admin','lifecycle','hash','admin',0)",
  );
  const token = createSession(source, { id: 'lifecycle-admin' } as Parameters<
    typeof createSession
  >[1]);
  const headers = {
    host: 'localhost:3000',
    origin: 'http://localhost:3000',
    cookie: `baseball_session=${token}`,
    'x-csrf-token': currentSession(source, token)!.csrf,
  };
  let instant = 100000;
  const options = {
    dataDirectory: directory,
    leaguePacing: {
      pitchMs: 1,
      slatePauseMs: 1000,
      now: () => instant,
      wait: (ms: number, signal: AbortSignal) => sleep(Math.min(ms, 2), undefined, { signal }),
    },
  };
  let app = buildApp(options);
  try {
    await app.ready();
    await vi.waitFor(() =>
      expect(source.prepare('SELECT count(*) AS n FROM league_game_runs').get()?.n).toBeGreaterThan(
        0,
      ),
    );
    const pause = await app.inject({
      method: 'POST',
      url: '/api/installation/worlds/default/pause',
      headers,
      payload: {},
    });
    expect(pause.statusCode).toBe(200);
    const pausedLeague = (await app.inject('/api/worlds/default/league')).json();
    expect(pausedLeague.season.progress.state).toBe('paused');
    const pausedDirectory = (await app.inject('/api/worlds/default/leagues')).json();
    expect(
      pausedDirectory.find((league: { id: string }) => league.id === pausedLeague.id).season
        .progress.state,
    ).toBe('paused');
    const otherLeague = (await app.inject(`/api/worlds/${second.id}/league`)).json();
    expect(otherLeague.season.progress.state).not.toBe('paused');
    const otherDirectory = (await app.inject(`/api/worlds/${second.id}/leagues`)).json();
    expect(
      otherDirectory.find((league: { id: string }) => league.id === otherLeague.id).season.progress
        .state,
    ).not.toBe('paused');
    const before = source
      .prepare(
        'SELECT game_id,cursor,inputs,next_play_at,stage_until FROM league_game_runs ORDER BY game_id',
      )
      .all();
    instant += 50000;
    using other = openLeagueDatabase(second.directory);
    await vi.waitFor(() =>
      expect(
        other.prepare('SELECT max(cursor) AS n FROM league_game_runs').get()?.n,
      ).toBeGreaterThan(0),
    );
    expect(
      source
        .prepare(
          'SELECT game_id,cursor,inputs,next_play_at,stage_until FROM league_game_runs ORDER BY game_id',
        )
        .all(),
    ).toEqual(before);
    await app.close();
    app = buildApp(options);
    await app.ready();
    expect((await app.inject('/api/worlds/default/league')).json().season.progress.state).toBe(
      'paused',
    );
    expect(
      source
        .prepare(
          'SELECT game_id,cursor,inputs,next_play_at,stage_until FROM league_game_runs ORDER BY game_id',
        )
        .all(),
    ).toEqual(before);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/installation/worlds/default/resume',
          headers,
          payload: {},
        })
      ).statusCode,
    ).toBe(200);
    expect((await app.inject('/api/worlds/default/league')).json().season.progress.state).not.toBe(
      'paused',
    );
    const resumedDirectory = (await app.inject('/api/worlds/default/leagues')).json();
    expect(
      resumedDirectory.find((league: { id: string }) => league.id === pausedLeague.id).season
        .progress.state,
    ).not.toBe('paused');
    const after = source
      .prepare(
        'SELECT game_id,cursor,inputs,next_play_at,stage_until FROM league_game_runs ORDER BY game_id',
      )
      .all();
    expect(after).toEqual(
      before.map((row) => ({
        ...row,
        next_play_at: row.next_play_at == null ? null : Number(row.next_play_at) + 50000,
        stage_until: row.stage_until == null ? null : Number(row.stage_until) + 50000,
      })),
    );
    instant += 10000;
    await vi.waitFor(() =>
      expect(
        source.prepare('SELECT max(cursor) AS n FROM league_game_runs').get()?.n,
      ).toBeGreaterThan(0),
    );
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/installation/worlds/${second.id}`,
          headers,
          payload: { confirmation: 'Another World' },
        })
      ).statusCode,
    ).toBe(204);
    expect((await app.inject(`/api/worlds/${second.id}/world`)).statusCode).toBe(404);
  } finally {
    await app.close();
    source.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('serves health and another world while an editor waits for a world lock', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-editor-lock-'));
  const db = openLeagueDatabase(directory);
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    initializeLeague(db, { seed: 81, preset: 'short' });
    db.exec(
      "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','host','hash','admin',0)",
    );
    const token = createSession(db, { id: 'admin' } as Parameters<typeof createSession>[1]);
    const headers = {
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      cookie: `baseball_session=${token}`,
      'x-csrf-token': currentSession(db, token)!.csrf,
    };
    const catalog = openWorldCatalog(directory);
    ensureDefaultWorld(catalog, db);
    const second = addCatalogWorld(catalog, 'Second World', 92);
    const other = openLeagueDatabase(worldDirectory(directory, second));
    other.exec("UPDATE world_settings SET name='Second World'");
    other.close();
    catalog.close();
    app = buildApp({ dataDirectory: directory });
    await app.ready();
    const url = '/api/manage/teams/north-1/players/north-1-b1';
    const player = (await app.inject({ url, headers })).json().player;
    const payload = {
      revision: player.revision,
      profile: { ...player.profile, lastName: 'After Lock' },
    };
    db.exec('BEGIN IMMEDIATE');
    const saving = app.inject({ method: 'PUT', url, headers, payload });
    await sleep(100);
    expect((await app.inject('/api/health')).statusCode).toBe(200);
    expect((await app.inject(`/api/worlds/${second.id}/world`)).json().name).toBe('Second World');
    db.exec('COMMIT');
    expect((await saving).statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url, headers, payload })).statusCode).toBe(409);
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
    await app?.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
