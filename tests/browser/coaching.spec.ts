import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { initializeLeague, readSeason } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';

test('shows club staff and allows an admin to edit a coach', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-coach-ui-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 71, preset: 'short' });
  const season = readSeason(db)!;
  const slot = db
    .prepare(
      `SELECT team_id,coach_id FROM coach_assignments
    WHERE season_id=? AND role='bench' AND ended_at IS NULL LIMIT 1`,
    )
    .get(season.id)!;
  const player = db
    .prepare('SELECT id FROM players WHERE public_known=1 ORDER BY id LIMIT 1')
    .get()!;
  db.prepare("INSERT INTO world_honor_windows VALUES(1,0,'test','{}','{}')").run();
  for (const scope of ['overall', 'ecosystem:default'])
    db.prepare("INSERT INTO world_honors VALUES(1,?,'mvp',?,'{}')").run(scope, player.id);
  db.prepare("INSERT INTO hall_inductions VALUES(?,1,'{}')").run(player.id);
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/world`);
    await expect(page.getByRole('heading', { name: 'World honors' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Hall of Fame' })).toBeVisible();
    await page.goto(`${url}/player/${player.id}`);
    await expect(page.getByRole('heading', { name: 'Hall of Fame' })).toBeVisible();
    await page.goto(`${url}/teams/${slot.team_id}`);
    await expect(page.getByRole('heading', { name: 'Coaching staff' })).toBeVisible();
    await page.goto(`${url}/coaches/${slot.coach_id}`);
    await expect(page.getByRole('heading', { name: 'Assignments' })).toBeVisible();
    await page.goto(`${url}/manage/coaches/${slot.coach_id}`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('coaching test password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByRole('button', { name: 'Edit Coach' }).click();
    const dialog = page.getByRole('dialog', { name: 'Coach' });
    await expect(dialog.getByText('Coaching strengths')).toBeVisible();
    await dialog.getByLabel('Name', { exact: true }).fill('Updated Coach');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Updated Coach' })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Edit Coach' }).click();
    await expect(dialog.getByLabel('Name', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
