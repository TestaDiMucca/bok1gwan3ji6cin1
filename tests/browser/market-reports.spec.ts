import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { hashPassword } from '#server/application/management/passwords';
import { recordMarketActivity } from '#server/baseball/offseason/pool/report';

test('shows aggregate market reports to administrators', async ({ page, request }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-market-report-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 71, preset: 'short' });
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
  ).run(await hashPassword('market report password'));
  recordMarketActivity(db, 'continental-1', 'private-operation', 'retired', 2);
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    expect(
      (await request.get(`${url}/api/manage/leagues/continental/market-reports`)).status(),
    ).toBe(401);
    await page.goto(`${url}/manage`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('market report password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
    await page.goto(`${url}/manage/leagues/continental`);
    const reports = page.getByRole('button', { name: 'Market reports' });
    await reports.focus();
    await reports.press('Enter');
    await expect(page.getByText('Retired', { exact: true })).toBeVisible();
    await expect(page.getByText('private-operation')).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
