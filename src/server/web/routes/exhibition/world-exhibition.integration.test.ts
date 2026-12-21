import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { ExhibitionPreview, ExhibitionSetup } from '#models/exhibition-setup';
import type { ExhibitionUpdate } from '#models/exhibition';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

it('validates selections and completes a world-team exhibition without persisting game effects', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-world-exhibition-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, {
    seed: 81,
    preset: 'short',
    mode: 'real-time',
    openingDate: '2099-01-01',
  });
  const app = buildApp({
    dataDirectory: directory,
    exhibitionPitchMs: 0,
    allowAdminBootstrap: true,
  });
  const tables = [
    'players',
    'player_injuries',
    'player_readiness',
    'temporary_events',
    'manager_working_plans',
    'league_game_runs',
    'league_game_events',
    'league_game_results',
    'stats_player_totals',
    'stats_team_totals',
  ];
  const snapshot = () =>
    tables.map((table) =>
      db
        .prepare(`SELECT * FROM ${table}`)
        .all()
        .map((row) => JSON.stringify(row))
        .sort(),
    );
  try {
    await app.ready();
    const setup = (await app.inject('/api/exhibition/setup')).json<ExhibitionSetup>();
    expect(setup.away).toBeDefined();
    const selection = {
      away: setup.away!,
      home: setup.home!,
      modifier: 'blowout',
      designatedHitter: false,
      regulationInnings: 1,
    };
    const start = (payload: typeof selection) =>
      app.inject({ method: 'POST', url: '/api/exhibition/start', payload });
    expect((await start({ ...selection, home: selection.away })).statusCode).toBe(409);
    expect((await start({ ...selection, regulationInnings: 0 })).statusCode).toBe(400);
    expect((await start({ ...selection, modifier: 'invalid' })).statusCode).toBe(400);
    expect((await start({ ...selection, away: 'missing' })).statusCode).toBe(409);
    const before = snapshot();
    const previewResponse = await app.inject({
      method: 'POST',
      url: '/api/exhibition/preview',
      payload: selection,
    });
    expect(previewResponse.statusCode).toBe(200);
    const preview = previewResponse.json<ExhibitionPreview>();
    expect(preview.away.lineup).toHaveLength(9);
    expect(preview.away.lineup.some((player) => player.position === 'P')).toBe(true);
    expect(snapshot()).toEqual(before);
    const dhPreview = await app.inject({
      method: 'POST',
      url: '/api/exhibition/preview',
      payload: { ...selection, designatedHitter: true },
    });
    expect(
      dhPreview.json<ExhibitionPreview>().away.lineup.some((player) => player.position === 'DH'),
    ).toBe(true);
    const response = await start(selection);
    expect(response.statusCode).toBe(200);
    expect(response.json<ExhibitionUpdate>()).not.toHaveProperty('adminModifiers');
    expect(response.json<ExhibitionUpdate>().snapshot).toMatchObject({
      status: 'playing',
      away: { id: selection.away },
      home: { id: selection.home },
      rules: { designatedHitter: false, regulationInnings: 1 },
    });
    const started = response.json<ExhibitionUpdate>().snapshot;
    expect(started.away.lineup.map(({ id, position }) => ({ id, position }))).toEqual(
      preview.away.lineup.map(({ id, position }) => ({ id, position })),
    );
    expect(started.home.startingPitcher.id).toBe(preview.home.startingPitcher.id);
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/manage/sign-in',
      payload: { username: 'admin', password: 'beisbol' },
      headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
    });
    expect(signIn.statusCode).toBe(200);
    const signInSession = signIn.json<{ csrf: string }>();
    const passwordChange = await app.inject({
      method: 'POST',
      url: '/api/manage/password',
      payload: { password: 'permanent admin pass' },
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        cookie: String(signIn.headers['set-cookie']).split(';')[0],
        'x-csrf-token': signInSession.csrf,
      },
    });
    expect(passwordChange.statusCode).toBe(200);
    const adminSession = passwordChange.json<{ csrf: string }>();
    expect(adminSession.csrf).toBeTruthy();
    const adminUpdate = await app.inject({
      url: '/api/exhibition',
      headers: { cookie: String(passwordChange.headers['set-cookie']).split(';')[0] },
    });
    expect(adminUpdate.json<ExhibitionUpdate>().adminModifiers?.game).toMatchObject({
      kind: 'blowout',
    });
    await expect
      .poll(
        async () => (await app.inject('/api/exhibition')).json<ExhibitionUpdate>().snapshot.status,
        {
          timeout: 15_000,
        },
      )
      .toBe('final');
    const reset = await app.inject({ method: 'POST', url: '/api/exhibition/reset' });
    expect(reset.json<ExhibitionUpdate>()).toMatchObject({
      snapshot: { status: 'waiting' },
      cursor: 0,
    });
    expect(
      (await start({ ...selection, away: selection.home, home: selection.away })).statusCode,
    ).toBe(200);
    await expect
      .poll(
        async () => (await app.inject('/api/exhibition')).json<ExhibitionUpdate>().snapshot.status,
        { timeout: 15_000 },
      )
      .toBe('final');
    expect(snapshot()).toEqual(before);
  } finally {
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('allows lineup preview while paused but blocks starting the exhibition', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-paused-exhibition-preview-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, {
    seed: 82,
    preset: 'short',
    mode: 'real-time',
    openingDate: '2099-01-01',
  });
  db.close();
  const app = buildApp({ dataDirectory: directory, maintenanceMode: true });
  try {
    await app.ready();
    const setup = (await app.inject('/api/exhibition/setup')).json<ExhibitionSetup>();
    const selection = {
      away: setup.away!,
      home: setup.home!,
      modifier: 'none',
      designatedHitter: setup.designatedHitter,
      regulationInnings: 9,
    };
    const preview = await app.inject({
      method: 'POST',
      url: '/api/exhibition/preview',
      payload: selection,
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json<ExhibitionPreview>().away.lineup).toHaveLength(9);

    const start = await app.inject({
      method: 'POST',
      url: '/api/exhibition/start',
      payload: selection,
    });
    expect(start.statusCode).toBe(409);
    expect(start.json()).toMatchObject({ error: 'Simulation is paused.' });
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
