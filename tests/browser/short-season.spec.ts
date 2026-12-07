import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';

test('the short league crowns a champion and opens the clinching box score', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-browser-champion-'));
  const database = openLeagueDatabase(directory);
  try {
    initializeLeague(database, { seed: 2000, preset: 'short' });
  } finally {
    database.close();
  }
  const app = buildApp({
    dataDirectory: directory, leaguePacing: { pitchMs: 0, slatePauseMs: 0 },
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });

  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/league/playoffs`);
    await expect(page.getByRole('region', { name: 'Champion', exact: true })).toBeVisible({ timeout: 15_000 });
    const final = page.getByRole('article', { name: 'Final', exact: true });
    await final.getByRole('link', { name: /^Game .* · Final$/ }).last().click();
    await expect(page).toHaveURL(/\/league\/games\/continental-1-postseason-final-\d$/);
    await expect(page.getByRole('table', { name: 'Line score' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Playoffs' })).toBeVisible();
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
