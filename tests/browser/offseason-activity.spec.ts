import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('Hot Stove exposes only settled activity and navigates bounded pages with the keyboard', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'hot-stove-browser-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 111, preset: 'short' });
  db.prepare(
    "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]','north-1')",
  ).run();
  db.prepare(
    "INSERT INTO offseason_windows(season_id,league_id,phase,round,seed,policy_version,paused) VALUES('continental-1','continental','market',2,111,'offseason-market-v1',1)",
  ).run();
  db.prepare('UPDATE offseason_clock SET paused=1 WHERE id=1').run();
  db.prepare('DELETE FROM offseason_transactions').run();
  const contract = db
    .prepare("SELECT id,player_id AS player FROM player_contracts WHERE team_id='north-1' LIMIT 1")
    .get()!;
  for (let i = 0; i < 12; i++)
    db.prepare(
      `INSERT INTO offseason_transactions(id,operation_key,league_id,team_id,player_id,contract_id,kind,source,occurred_at,public_visible)
    VALUES(?,?,'continental','north-1',?,?,'signing','test',?,1)`,
    ).run(`activity-${i}`, `activity-${i}`, contract.player, contract.id, i);
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    maintenanceMode: true,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    await page.goto(`${url}/league/schedule?panel=hot-stove`);
    await expect(page.getByRole('heading', { name: 'Player market' })).toBeVisible();
    const activity = page.getByRole('region', { name: 'Transactions' });
    const table = activity.getByRole('table', { name: 'Transactions' });
    await expect(table.getByRole('columnheader')).toHaveText([
      'Player',
      'Transaction',
      'Date',
      'Contract',
    ]);
    await expect(table.locator('tbody tr')).toHaveCount(10);
    await expect(table.getByText('North', { exact: true })).toHaveCount(0);
    await expect(activity.getByText('Page 1', { exact: true })).toBeVisible();
    await activity.getByRole('button', { name: 'Next', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(table.locator('tbody tr')).toHaveCount(2);
    await expect(activity.getByText('Page 2', { exact: true })).toBeVisible();
    await expect(activity.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
    await activity.getByRole('button', { name: 'Previous', exact: true }).click();
    await expect(table.locator('tbody tr')).toHaveCount(10);
    const publicRead = await page.request.get(`${url}/api/league/transactions`);
    expect(JSON.stringify(await publicRead.json())).not.toMatch(
      /annualBudget|valuation|potential|__farm/,
    );
    expect((await page.request.get(`${url}/api/manage/teams/north-1/contracts`)).status()).toBe(
      401,
    );
  } finally {
    await page.context().close();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
