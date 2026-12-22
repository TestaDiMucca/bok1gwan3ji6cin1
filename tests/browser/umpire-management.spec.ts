import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('opens umpire details from the directory and edits in a dialog', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-umpire-ui-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 72, preset: 'short' });
  const season = readSeason(db)!;
  const crew = db
    .prepare('SELECT id,chief FROM umpire_crews WHERE league_id=? ORDER BY id LIMIT 1')
    .get(season.leagueId)!;
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    const publicProfile = await page.request.get(
      `${url}/api/umpires/${encodeURIComponent(String(crew.id))}`,
    );
    expect(publicProfile.status()).toBe(200);
    expect((await publicProfile.json()).chief).toBe(crew.chief);
    await page.goto(`${url}/manage/characters/umpires?league=${season.leagueId}`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('umpire test password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('heading', { name: 'Umpires' }).first()).toBeVisible();
    await page.goto(`${url}/manage/characters/umpires?league=${season.leagueId}`);
    await expect(page.getByRole('combobox', { name: /Crew for/ }).first()).toBeVisible();
    await page.getByRole('link', { name: new RegExp(String(crew.chief)) }).click();
    await expect(page.getByRole('heading', { name: String(crew.chief) })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: String(crew.chief) })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Selection scorecards' })).toBeVisible();
    await page.getByRole('button', { name: 'Edit Umpire' }).click();
    const dialog = page.getByRole('dialog', { name: 'Umpire' });
    await dialog.getByLabel('Name', { exact: true }).fill('Updated Umpire');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Updated Umpire' })).toBeVisible();
    await page.getByRole('link', { name: 'Umpires' }).first().click();
    await expect(page.getByRole('link', { name: /Updated Umpire/ })).toBeVisible();
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
