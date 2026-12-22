import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { hashPassword } from '#server/application/management/passwords';
import { openOffseason, readOffseason } from '#server/baseball/offseason/windows/repository';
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
    const outlookPath = '/api/manage/teams/north-1/financial-outlook';
    expect((await app.inject(outlookPath)).statusCode).toBe(401);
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
    const outlook = await app.inject({ url: outlookPath, headers: auth });
    expect(outlook.statusCode).toBe(200);
    expect(outlook.json().rows).toHaveLength(5);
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
    db.prepare(
      "UPDATE offseason_windows SET phase='repair',paused=0,blocked_reason='Review repair.' WHERE season_id='continental-1'",
    ).run();
    const retry = await app.inject({
      method: 'PUT',
      url: path,
      headers: auth,
      payload: {
        seasonId: 'continental-1',
        revision: readOffseason(db, 'continental-1')!.revision,
        action: 'retry',
      },
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toMatchObject({ phase: 'repair', blockedReason: null });
    expect(
      db
        .prepare("SELECT action FROM management_activity WHERE subject='continental'")
        .all()
        .some(({ action }) => action === 'Retried roster repair'),
    ).toBe(true);
    const frontPath = '/api/manage/teams/north-1/front-office-policy';
    const front = await app.inject({ url: frontPath, headers: auth });
    const invalidQuirk = await app.inject({
      method: 'PUT',
      url: frontPath,
      headers: auth,
      payload: { revision: front.json().revision, quirks: [{ key: 'homegrown', strength: 9 }] },
    });
    expect(invalidQuirk.statusCode).toBe(400);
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
    const frontOfficePath = '/api/manage/teams/north-1/front-office-policy';
    const policyCountBeforeRead = Number(
      db.prepare('SELECT count(*) AS n FROM club_front_office_policies').get()!.n,
    );
    const frontOfficeRead = await app.inject({ url: frontOfficePath, headers: auth });
    expect(frontOfficeRead.statusCode).toBe(200);
    expect(frontOfficeRead.json().revision).toBe(0);
    expect(
      Number(db.prepare('SELECT count(*) AS n FROM club_front_office_policies').get()!.n),
    ).toBe(policyCountBeforeRead);
    const frontOfficeSave = await app.inject({
      method: 'PUT',
      url: frontOfficePath,
      headers: auth,
      payload: { revision: 0, quirks: [{ key: 'stingy', strength: 0.75 }] },
    });
    expect(frontOfficeSave.statusCode).toBe(200);
    expect(frontOfficeSave.json()).toMatchObject({
      revision: 1,
      quirks: [{ key: 'stingy', strength: 0.75 }],
      effective: { annualSalaryCapRate: 0.1 },
    });
    const staleFrontOffice = await app.inject({
      method: 'PUT',
      url: frontOfficePath,
      headers: auth,
      payload: { revision: 0, quirks: [] },
    });
    expect(staleFrontOffice.statusCode).toBe(409);
    const budgetPath = '/api/manage/teams/north-1/budget';
    expect((await app.inject(budgetPath)).statusCode).toBe(401);
    const budgetRead = await app.inject({ url: budgetPath, headers: auth });
    expect(budgetRead.statusCode).toBe(200);
    expect(budgetRead.json()).toMatchObject({
      fundingMode: 'automatic',
      annualBudget: expect.any(Number),
      committedSalary: expect.any(Number),
      releasedGuarantees: expect.any(Number),
      reservedOffers: expect.any(Number),
      repairOverruns: expect.any(Number),
    });
    expect(JSON.stringify(budgetRead.json())).not.toMatch(/offers|valuation|preferences/);
    const budgetSave = await app.inject({
      method: 'PUT',
      url: budgetPath,
      headers: auth,
      payload: {
        action: 'manual',
        annualBudget: 900,
        reason: 'Adjust club funding',
        operationKey: 'manual-budget-test',
        revision: budgetRead.json().revision,
      },
    });
    expect(budgetSave.statusCode).toBe(200);
    expect(budgetSave.json()).toMatchObject({ fundingMode: 'manual', annualBudget: 900 });
    expect(
      db
        .prepare("SELECT action FROM management_activity WHERE subject='north-1'")
        .all()
        .some(({ action }) => String(action).includes('Adjust club funding')),
    ).toBe(true);
    const staleBudget = await app.inject({
      method: 'PUT',
      url: budgetPath,
      headers: auth,
      payload: {
        action: 'automatic',
        reason: 'Restore funding',
        operationKey: 'automatic-budget-test',
        revision: budgetRead.json().revision,
      },
    });
    expect(staleBudget.statusCode).toBe(409);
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
