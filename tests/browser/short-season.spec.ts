import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { placeOnInjuredList } from '#server/baseball/league/workload/injured-list';
import { initializeLeague, readTeamRoster } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('the short league crowns a champion and opens the clinching box score', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-browser-champion-'));
  const database = openLeagueDatabase(directory);
  let teamId: string;
  let injured: string;
  try {
    initializeLeague(database, { seed: 2000, preset: 'short' });
    teamId = String(database.prepare('SELECT id FROM teams ORDER BY id LIMIT 1').get()?.id);
    const catcher = readTeamRoster(database, teamId)!.lineup.find(
      ({ position }) => position === 'C',
    )!;
    injured = catcher.name;
    placeOnInjuredList(database, catcher.id, 12);
  } finally {
    database.close();
  }
  const app = buildApp({
    dataDirectory: directory,
    leaguePacing: { pitchMs: 0, slatePauseMs: 0 },
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });

  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/league/teams/${teamId}`);
    const injuredList = page.getByRole('table', { name: 'Injured List', exact: true });
    await expect(injuredList.getByRole('rowheader', { name: injured })).toBeVisible();
    await expect(injuredList.getByRole('columnheader', { name: 'Position' })).toBeVisible();
    await expect(injuredList.getByRole('cell', { name: 'C' })).toBeVisible();
    await page.goto(`${url}/league/schedule`);
    const playoffs = page.getByRole('tab', { name: 'Playoffs', exact: true });
    await expect(playoffs).toBeVisible({ timeout: 15_000 });
    await playoffs.click();
    await expect(page).toHaveURL(`${url}/league/schedule?panel=playoffs`);
    await expect(page.getByRole('region', { name: 'Champion', exact: true })).toBeVisible({
      timeout: 15_000,
    });
    const final = page.getByRole('article', { name: 'Final', exact: true });
    await final
      .getByRole('link', { name: /^Game .* · Final$/ })
      .last()
      .click();
    await expect(page).toHaveURL(/\/league\/games\/continental-1-postseason-final-\d$/);
    await expect(page.getByRole('table', { name: 'Line score' })).toBeVisible();
    const pitching = page.getByRole('table', { name: /^Pitching ·/ });
    await expect(
      page.getByText('AVG, OPS, and ERA are for the postseason through this game.'),
    ).toHaveCount(0);
    await expect(pitching.getByRole('columnheader', { name: /^(W|L|SV|HLD)$/ })).toHaveCount(0);
    await expect(pitching.getByRole('rowheader', { name: 'Totals', exact: true })).toBeVisible();
    await expect.poll(() => pitching.locator('tbody tr').count()).toBeGreaterThan(1);
    const playLog = page.getByRole('region', { name: 'Play log' });
    await expect(playLog).toBeVisible();
    await expect(playLog.getByText(/replaces.* · P/).first()).toBeAttached();
    await expect(
      page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Playoffs' }),
    ).toHaveAttribute('href', '/league/schedule?panel=playoffs&season=1');
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
