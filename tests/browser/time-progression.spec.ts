import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('admins inspect and edit progression with keyboard focus on narrow screens', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-time-ui-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const player = db
    .prepare(
      `SELECT m.player_id,m.team_id FROM player_memberships m
    JOIN players p ON p.id=m.player_id WHERE m.ended_at IS NULL AND p.public_known=1 LIMIT 1`,
    )
    .get()!;
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/players`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('time progression test password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page).toHaveURL(/\/manage\/players/);
    await expect(page.locator('.management-list a').first()).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${url}/players/${player.player_id}`);
    const menu = page.getByRole('button', { name: /Actions for/ });
    await menu.press('Enter');
    await page.getByRole('menuitem', { name: 'Hidden properties' }).press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Hidden properties' });
    await expect(dialog.getByRole('columnheader', { name: 'Age adjustment' })).toBeVisible();
    await expect(dialog.getByRole('columnheader', { name: 'Meaning' })).toHaveCount(0);
    await dialog.getByText('Age', { exact: true }).focus();
    await expect(page.getByRole('tooltip')).toHaveText('Age on the world calendar');
    await dialog.getByRole('button', { name: 'Close' }).focus();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await page.goto(`${url}/manage/teams/${player.team_id}/players/${player.player_id}`);
    await expect(page.locator('.editor-summary h2').last()).toHaveText('Time progression');
    await page.getByRole('button', { name: 'Edit Time progression' }).click();
    const editor = page.getByRole('dialog', { name: 'Time progression' });
    await editor.getByLabel('Age', { exact: true }).fill('35');
    const response = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().endsWith('/time'),
    );
    await editor.getByRole('button', { name: 'Save changes' }).click();
    expect((await response).headers()['cache-control']).toBe('no-store');
    await expect(editor).toHaveCount(0);
    await expect(page.getByRole('row', { name: /Age 35/ })).toBeVisible();
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('*')]
        .filter(
          (element) =>
            element.scrollWidth > element.clientWidth + 10 &&
            getComputedStyle(element).overflowX === 'visible',
        )
        .slice(0, 25)
        .map((element) => [
          element.tagName,
          String(element.className).slice(0, 80),
          element.clientWidth,
          element.scrollWidth,
        ]),
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      JSON.stringify(overflow),
    ).toBeLessThanOrEqual(390);
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
