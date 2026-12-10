import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase, inTransaction } from '#server/storage/database';
import { hashPassword } from '#server/management/passwords';
import { openOffseason, readOffseason } from '#server/offseason/windows/repository';
import { defaultClubPolicy } from '#data/offseason/market-policy';

it('requires editor authentication and revisions for queued controls and exposes no private decision fields', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'market-routes-'));
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, {
      seed: 71,
      preset: 'short',
      mode: 'real-time',
      openingDate: '2099-01-01',
    });
    db.exec("INSERT INTO season_playoffs VALUES('continental-1','[]','north-1')");
    inTransaction(db, () => openOffseason(db, 'continental-1', Date.now()));
    db.exec('UPDATE offseason_windows SET paused=1');
    db.prepare(
      "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
    ).run(await hashPassword('offseason test password'));
    app = buildApp({ dataDirectory: directory });
    const path = '/api/manage/leagues/continental/offseason';
    expect((await app.inject(path)).statusCode).toBe(401);
    const headers = { host: 'localhost:3000', origin: 'http://localhost:3000' };
    const login = await app.inject({
      method: 'POST',
      url: '/api/manage/sign-in',
      headers,
      payload: { username: 'admin', password: 'offseason test password' },
    });
    expect(login.statusCode).toBe(200);
    const auth = {
      ...headers,
      cookie: String(login.headers['set-cookie']).split(';')[0],
      'x-csrf-token': login.json().csrf,
    };
    const get = await app.inject({ url: path, headers: auth });
    expect(get.json()).toMatchObject({ phase: 'renewing', paused: true, round: 0 });
    const bad = await app.inject({
      method: 'PUT',
      url: path,
      headers: auth,
      payload: { seasonId: 'continental-1', revision: -1, action: 'advance' },
    });
    expect(bad.statusCode).toBe(409);
    const advance = await app.inject({
      method: 'PUT',
      url: path,
      headers: auth,
      payload: { seasonId: 'continental-1', revision: 0, action: 'advance' },
    });
    expect(advance.statusCode).toBe(200);
    await expect.poll(() => readOffseason(db, 'continental-1')?.round, { timeout: 5000 }).toBe(1);
    const world = (await app.inject('/api/worlds')).json()[0] as { id: string };
    const pause = await app.inject({
      method: 'POST',
      url: `/api/installation/worlds/${world.id}/pause`,
      headers: auth,
      payload: {},
    });
    expect(pause.statusCode).toBe(200);
    expect(readOffseason(db, 'continental-1')).toMatchObject({ worldPaused: true, round: 1 });
    const duringPause = await app.inject({
      method: 'PUT',
      url: path,
      headers: auth,
      payload: {
        seasonId: 'continental-1',
        revision: readOffseason(db, 'continental-1')!.revision,
        action: 'advance',
      },
    });
    expect(duringPause.statusCode).toBe(409);
    await app.close();
    app = buildApp({ dataDirectory: directory });
    await app.ready();
    expect(readOffseason(db, 'continental-1')).toMatchObject({ worldPaused: true, round: 1 });
    const resume = await app.inject({
      method: 'POST',
      url: `/api/installation/worlds/${world.id}/resume`,
      headers: auth,
      payload: {},
    });
    expect(resume.statusCode).toBe(200);
    expect(readOffseason(db, 'continental-1')).toMatchObject({
      worldPaused: false,
      paused: true,
      round: 1,
    });
    const policy = await app.inject({
      method: 'PUT',
      url: '/api/manage/teams/north-1/offseason-policy',
      headers: auth,
      payload: { revision: 0, policy: { ...defaultClubPolicy, worthScore: 99 } },
    });
    expect(policy.statusCode).toBe(200);
    expect(JSON.stringify(policy.json())).not.toMatch(
      /worthScore|totalWAR|potential|salaryAnchor|preferences/,
    );
    const malformed = await app.inject({
      method: 'PUT',
      url: '/api/manage/teams/north-1/offseason-policy',
      headers: auth,
      payload: {
        revision: 1,
        policy: {
          ...defaultClubPolicy,
          rolePriorities: { lineup: null, bench: 0, rotation: 0, bullpen: 0 },
        },
      },
    });
    expect(malformed.statusCode).toBe(400);
    const publicRead = await app.inject('/api/league');
    expect(publicRead.json().season.offseason).toBe(true);
    expect(JSON.stringify(publicRead.json())).not.toMatch(
      /worthScore|totalWAR|salaryAnchor|minimumSalaryFactor|annual_budget/,
    );
  } finally {
    await app?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
