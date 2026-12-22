import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

async function fixture(withCohort = false) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-visual-check-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short', mode: 'real-time', openingDate: '2099-01-01' });
  const park = String(db.prepare("SELECT park_id FROM teams WHERE id='north-1'").get()!.park_id);
  const summary = {
    batting: {
      g: 10,
      pa: 100,
      ab: 90,
      h: 20,
      hr: 2,
      doubles: 4,
      triples: 1,
      bb: 10,
      hbp: 0,
      sf: 0,
      tb: 32,
      r: 10,
    },
    battingMissing: {},
    pitching: {},
    pitchingMissing: {},
  };
  const insert = db.prepare('INSERT INTO park_team_stats VALUES(?,?,?,?,?,?,?)');
  for (const [venue, team] of [
    [park, 'north-1'],
    ['other', 'north-2'],
  ])
    insert.run(
      'continental-1',
      venue,
      1,
      team,
      10,
      JSON.stringify(summary),
      JSON.stringify(summary),
    );
  insert.run(
    'continental-1',
    park,
    2,
    'north-1',
    5,
    JSON.stringify(summary),
    JSON.stringify(summary),
  );
  db.prepare("INSERT INTO stats_player_totals VALUES(?,'regular',?,?,?,?,?,'{}')").run(
    'continental-1',
    'north-1',
    'north-1-b1',
    JSON.stringify({
      g: 10,
      pa: 40,
      ab: 35,
      h: 12,
      doubles: 2,
      triples: 0,
      hr: 2,
      bb: 5,
      hbp: 0,
      sf: 0,
      tb: 20,
    }),
    '{}',
    '{}',
  );
  db.exec('UPDATE stats_progress SET ready=1');
  if (withCohort) {
    db.prepare("INSERT INTO stats_team_totals VALUES(?,'regular',?,10,?,?,'{}','{}')").run(
      'continental-1',
      'north-1',
      JSON.stringify(summary.batting),
      '{}',
    );
    db.prepare("INSERT INTO stats_player_totals VALUES(?,'regular',?,?,?,?,?,'{}')").run(
      'continental-1',
      'north-1',
      'north-1-b2',
      JSON.stringify({ g: 10, pa: 40, ab: 35, h: 10, hr: 1, bb: 5, hbp: 0, sf: 0, tb: 15 }),
      '{}',
      '{}',
    );
  }
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  return {
    url,
    park,
    close: async () => {
      app.server.closeAllConnections();
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

async function prepare(page: Page, mode: 'light' | 'dark', width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: mode });
  await page.clock.setFixedTime(new Date('2026-01-01T12:00:00Z'));
  await page.addInitScript((value) => {
    if (!localStorage.getItem('the-baseball.color-mode'))
      localStorage.setItem('the-baseball.color-mode', value);
  }, mode);
}

for (const mode of ['light', 'dark'] as const) {
  test(`statistics and park visual baselines in ${mode} mode`, async ({ page }) => {
    const world = await fixture();
    try {
      await prepare(page, mode, 390);
      await page.goto(`${world.url}/worlds/default/stats?league=continental`);
      await expect(page.locator('.stats-table')).toBeVisible();
      await expect(page.locator('.stats-page')).toHaveScreenshot(`stats-narrow-${mode}.png`, {
        animations: 'disabled',
      });
      await page.setViewportSize({ width: 1280, height: 900 });
      await expect(page.locator('.stats-page')).toHaveScreenshot(`stats-wide-${mode}.png`, {
        animations: 'disabled',
      });
      await page.goto(`${world.url}/worlds/default/parks/${encodeURIComponent(world.park)}`);
      const panel = page.locator('.park-factors-panel');
      await expect(panel).toBeVisible();
      await expect(panel.locator('.stat-chart')).toBeVisible();
      await expect(panel).toHaveScreenshot(`park-${mode}.png`, { animations: 'disabled' });
    } finally {
      await world.close();
    }
  });

  test(`management budget visual baseline in ${mode} mode`, async ({ page }) => {
    const world = await fixture();
    try {
      await prepare(page, mode, 1280);
      await page.route('**/financial-outlook', (route) =>
        route.fulfill({
          json: {
            rows: [444, 293, 242, 166, 77].map((active, i) => ({
              ordinal: i + 1,
              funding: 582,
              source: i === 0 ? 'frozen' : 'currentBudget',
              sourceOrdinal: i === 0 ? null : 1,
              active,
              released: 0,
              reserved: 0,
              available: 582 - active,
            })),
            income: [{ ordinal: 1, ticketUnits: null, sponsorship: null }],
          },
        }),
      );
      await page.goto(`${world.url}/worlds/default/manage/teams/north-1`);
      await page.getByLabel('Username').fill('admin');
      await page.getByLabel('Password', { exact: true }).fill('beisbol');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByLabel('New password').fill('visual check browser password');
      await page.getByRole('button', { name: 'Save changes' }).click();
      const panel = page.locator('.financial-outlook');
      await expect(panel).toBeVisible();
      await expect(panel).toHaveScreenshot(`budget-${mode}.png`, { animations: 'disabled' });
    } finally {
      await world.close();
    }
  });
}

test('player visual charts support keyboard selection and responsive layouts', async ({ page }) => {
  const world = await fixture();
  try {
    await prepare(page, 'dark', 390);
    await page.route('**/api/worlds/default/players/north-1-b1/visual-stats', (route) =>
      route.fulfill({
        json: {
          scopes: [
            {
              seasonId: 'continental-1',
              season: 'Season 1',
              league: 'Continental',
              phase: 'regular',
              totalHits: { single: 2, homeRun: 1 },
              line: {
                pitches: {
                  fastball: { count: 20, velocityCount: 20, velocitySum: 1840, intentional: 0 },
                  curveball: { count: 5, velocityCount: 5, velocitySum: 390, intentional: 0 },
                },
                hits: {
                  single: { count: 2, bins: { '0:8': 1, '9:10': 1 } },
                  homeRun: { count: 1, bins: { '17:16': 1 } },
                },
              },
            },
          ],
        },
      }),
    );
    await page.goto(`${world.url}/worlds/default/players/north-1-b1`);
    const profile = page.locator('section[aria-label="Pitch profile"]');
    await expect(profile).toBeVisible();
    const curve = profile.getByRole('button', { name: /Curveball/ });
    await curve.focus();
    await page.keyboard.press('Enter');
    await expect(curve).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Home runs' }).click();
    await expect(page.getByRole('button', { name: 'Home runs' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.screenshot({ path: test.info().outputPath('player-narrow-dark.png') });
    const spray = page.locator('section[aria-label="Hit spray"]');
    await expect(spray.getByRole('img', { name: 'Hit spray' })).toBeVisible();
    await expect(profile.getByRole('img', { name: 'Illustrative pitch movement' })).toBeVisible();
    const narrowProfile = await profile.boundingBox();
    const narrowSpray = await spray.boundingBox();
    expect(narrowSpray!.y).toBeGreaterThan(narrowProfile!.y);
    await curve.click();
    await spray.getByRole('button', { name: 'Home runs' }).click();
    await page.setViewportSize({ width: 1280, height: 900 });
    const wideProfile = await profile.boundingBox();
    const wideSpray = await spray.boundingBox();
    expect(wideSpray!.y).toBeCloseTo(wideProfile!.y, 0);
    expect(wideSpray!.y + wideSpray!.height).toBeCloseTo(wideProfile!.y + wideProfile!.height, 0);
    expect(wideSpray!.x).toBeGreaterThan(wideProfile!.x);
    await expect(profile.locator('.player-chart-key')).toBeVisible();
    await profile.screenshot({ path: test.info().outputPath('pitch-profile-wide.png') });
    await spray.screenshot({ path: test.info().outputPath('hit-spray-wide.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      1280,
    );
    await page.evaluate(() => localStorage.setItem('the-baseball.color-mode', 'light'));
    await page.reload();
    await expect(profile).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'light');
    await profile.screenshot({ path: test.info().outputPath('pitch-profile-light.png') });
    await spray.screenshot({ path: test.info().outputPath('hit-spray-light.png') });
  } finally {
    await world.close();
  }
});

test('comparison and career controls preserve scope and work at narrow widths', async ({
  page,
}) => {
  const world = await fixture(true);
  try {
    await prepare(page, 'dark', 390);
    await page.goto(`${world.url}/worlds/default/stats?league=continental&season=1`);
    const extra = page.getByRole('switch', { name: 'Extra stats' });
    await extra.click();
    await page.reload();
    await expect(extra).toBeChecked();
    await expect(page).toHaveURL(/league=continental&season=1/);
    const compare = page.getByRole('button', { name: 'Player comparison / League distribution' });
    await compare.click();
    await expect(page.getByText('2 qualified players')).toBeVisible();
    const first = page.getByLabel('First player');
    await first.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('table').last()).toBeVisible();
    await page
      .locator('.cohort-toggle')
      .locator('..')
      .screenshot({ path: test.info().outputPath('cohort-narrow-dark.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.goto(`${world.url}/worlds/default/players/north-1-b1`);
    await page.getByRole('button', { name: 'Chart', exact: true }).click();
    await expect(page.getByRole('img', { name: 'OPS' })).toBeVisible();
    await page
      .locator('.player-career-panel')
      .screenshot({ path: test.info().outputPath('career-narrow-dark.png') });
    const plot = page.getByRole('slider', { name: 'OPS' });
    await plot.focus();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await page.reload();
    await expect(page.getByRole('img', { name: 'OPS' })).toBeVisible();
    await page.goto(`${world.url}/worlds/default/teams/north-1?league=continental&tab=performance`);
    const timeline = page.getByRole('heading', { name: 'Runs over time' });
    await expect(timeline).toBeVisible();
    await expect(page.getByRole('button', { name: 'Postseason', exact: true })).toBeDisabled();
    await timeline
      .locator('..')
      .screenshot({ path: test.info().outputPath('timeline-narrow-dark.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await world.close();
  }
});

test('the screenshot comparison detects a missing Stats section gap', async ({ page }) => {
  const world = await fixture();
  try {
    await prepare(page, 'light', 390);
    await page.goto(`${world.url}/worlds/default/stats?league=continental`);
    await expect(page.locator('.stats-table')).toBeVisible();
    await page.addStyleTag({
      content:
        '.stats-page .tab-block-panel > .visual-stat-section { margin-block-start: 0 !important; }',
    });
    await expect(page.locator('.stats-page')).not.toHaveScreenshot('stats-narrow-light.png', {
      animations: 'disabled',
    });
  } finally {
    await world.close();
  }
});
