import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('opens the isolated All-Star game from the league overview', async ({ page, request }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-all-star-browser-'));
  const db = openLeagueDatabase(directory);
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    initializeLeague(db, { seed: 81, preset: 'short', mode: 'constant' });
    const season = readSeason(db)!;
    db.prepare("UPDATE seasons SET rules=json_set(rules,'$.allStarGame',true) WHERE id=?").run(
      season.id,
    );
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: season.leagueId,
      limit: { kind: 'through-slate', slate: 3 },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    app = buildApp({
      dataDirectory: directory,
      webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
      maintenanceMode: true,
    });
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${url}/leagues/${season.leagueId}`);
    const link = page.getByRole('link', { name: 'All-Star game' });
    await expect(link).toBeVisible();
    const href = await link.getAttribute('href');
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole('region', { name: 'Game details' })).toBeVisible();
    const response = await request.get(`${url}/api${href}`);
    expect(response.ok()).toBe(true);
    const body = await response.json();
    expect(body.snapshot.status).toBe('playing');
    expect(JSON.stringify(body)).not.toContain('privateScouting');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    app?.server.closeAllConnections();
    await app?.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
