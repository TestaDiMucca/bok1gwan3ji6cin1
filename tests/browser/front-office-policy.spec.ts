import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('front-office policy uses a scrollable editor and shared selection controls', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-front-office-ui-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const team = db
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
      JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary'
      ORDER BY t.id LIMIT 1`,
    )
    .get()!;
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/teams/${team.id}`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('front office test password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByRole('button', { name: 'Edit Front-office policy' }).click();
    const dialog = page.getByRole('dialog', { name: 'Front-office policy' });
    const select = dialog.getByRole('button', { name: 'Front-office items' });
    await select.click();
    const options = page.getByRole('menuitemcheckbox');
    while (await page.getByRole('menuitemcheckbox', { checked: true }).count())
      await page.getByRole('menuitemcheckbox', { checked: true }).first().click();
    await page.getByRole('menuitemcheckbox', { name: 'Stingy' }).click();
    await expect(page.getByRole('menuitemcheckbox', { name: 'Big spender' })).toBeDisabled();
    await select.click();
    await expect(options).toHaveCount(0);
    await expect(dialog.getByRole('slider', { name: 'Stingy strength' })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await dialog.getByText('Individual estimates').click();
    const save = dialog.getByRole('button', { name: 'Save changes' });
    await expect(save).toBeInViewport();
    const response = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().endsWith('/front-office-policy'),
    );
    await save.click();
    expect((await response).ok()).toBeTruthy();
    await expect(dialog).toHaveCount(0);
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
