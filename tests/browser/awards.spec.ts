import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { openCompletedMarketSeason } from '#server/baseball/offseason/fixtures/market';

test('award history groups, previews and pages with keyboard and narrow layouts', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-award-browser-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 71, preset: 'short' });
  const season = openCompletedMarketSeason(db);
  const ring = db
    .prepare(
      "SELECT recipient_id,context FROM season_awards WHERE season_id=? AND category='championshipRing' LIMIT 1",
    )
    .get(season)!;
  const player = String(ring.recipient_id);
  const team = String(JSON.parse(String(ring.context)).teamId);
  for (let n = 2; n <= 22; n++) {
    const id = `award-browser-${n}`;
    db.prepare(
      `INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
      SELECT ?,league_id,?,seed,preset,rules,tuning_profile FROM seasons WHERE id=?`,
    ).run(id, n, season);
    db.prepare("INSERT INTO award_runs VALUES(?,'complete','test',?,NULL)").run(id, n);
    db.prepare(`INSERT INTO season_awards VALUES(?,'championshipRing',?,'player',?,?,?,NULL)`).run(
      id,
      player,
      player,
      JSON.stringify({
        ...JSON.parse(String(ring.context)),
        seasonId: id,
        seasonName: `Season ${n}`,
      }),
      '{}',
    );
  }
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/player/${player}`);
    const ringButton = page.getByRole('button', { name: /Championship Ring/ });
    await expect(ringButton).toContainText('22');
    await ringButton.scrollIntoViewIfNeeded();
    await ringButton.evaluate((button) => button.focus({ preventScroll: true }));
    await expect(page.getByRole('tooltip')).toContainText('Season 22');
    await expect(page.locator('.award-preview').first().locator('li')).toHaveCount(10);
    await ringButton.press('Enter');
    await expect(ringButton).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByText('Page 2 of 2')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.goto(`${url}/teams/${team}?league=continental&season=1`);
    const awards = page.getByRole('heading', { name: 'Awards' });
    await expect(page.getByRole('tab', { name: 'Roster' })).toBeVisible();
    await expect(awards).toHaveCount(0);
    await page.getByRole('tab', { name: 'Performance' }).click();
    await expect(awards).toBeVisible();
    await expect(page.getByRole('button', { name: /League Trophy/ })).toBeVisible();
    await page.getByRole('tab', { name: 'Schedule' }).click();
    await expect(awards).toHaveCount(0);
  } finally {
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
