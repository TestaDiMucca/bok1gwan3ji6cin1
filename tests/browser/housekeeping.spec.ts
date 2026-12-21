import { expect, test } from '@playwright/test';
import { readRenderMetrics, trackRenderMetrics } from './render-metrics.ts';

test('a route render failure preserves navigation and can recover on reload', async ({ page }) => {
  await page.route('**/api/teams', (route) => route.fulfill({ json: [{}] }));
  await page.goto('/teams');
  await expect(page.getByRole('alert')).toContainText('This page could not be loaded.');
  const reload = page.getByRole('button', { name: 'Reload page' });
  await reload.focus();
  await expect(reload).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'Site' })).toBeVisible();
  await page.unroute('**/api/teams');
  await reload.press('Enter');
  await expect(page.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('unchanged directory polling records render costs', async ({ page }, testInfo) => {
  await trackRenderMetrics(page);
  await page.clock.install();
  await page.goto('/teams');
  await expect(page.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
  await expect(
    page.locator('.team-directory').or(page.getByText('No teams are available yet.')),
  ).toBeVisible();
  const before = await readRenderMetrics(page);
  const refreshed = page.waitForResponse((response) => response.url().endsWith('/api/teams'));
  await page.clock.fastForward(30_000);
  await (await refreshed).finished();
  await page.clock.runFor(100);
  const after = await readRenderMetrics(page);
  expect(before.commits).toBeGreaterThan(0);
  const delta = {
    commits: after.commits - before.commits,
    longTasks: after.longTasks.slice(before.longTasks.length),
  };
  process.stdout.write(`Directory render measurements: ${JSON.stringify(delta)}\n`);
  await testInfo.attach('unchanged-poll-render-measurements', {
    body: JSON.stringify({ before, after }),
    contentType: 'application/json',
  });
});

test('polling keeps the last directory on failure and resumes when visible', async ({ page }) => {
  await page.clock.install();
  let requests = 0;
  await page.route('**/api/teams', async (route) => {
    requests++;
    if (requests === 2) await route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    else await route.continue();
  });
  await page.goto('/teams');
  await expect(page.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
  await expect.poll(() => requests).toBe(1);
  await page.clock.fastForward(30_000);
  await expect(
    page.getByRole('status').filter({ hasText: 'Updates could not be loaded' }),
  ).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.fastForward(120_000);
  expect(requests).toBe(2);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => requests).toBe(3);
  await expect(page.getByText('Updates could not be loaded.', { exact: false })).toHaveCount(0);
});

test('the site notice suppresses duplicate page notices until the site reconnects', async ({
  page,
}) => {
  await page.clock.install();
  let failing = false;
  await page.route('**/api/worlds', (route) =>
    failing ? route.fulfill({ status: 503 }) : route.continue(),
  );
  await page.route('**/api/teams', (route) =>
    failing ? route.fulfill({ status: 503 }) : route.continue(),
  );
  await page.goto('/teams');
  await expect(page.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
  await expect(
    page.locator('.team-directory').or(page.getByText('No teams are available yet.')),
  ).toBeVisible();
  failing = true;
  await page.clock.fastForward(30_000);
  const notices = page.getByRole('status').filter({ hasText: 'Updates could not be loaded.' });
  await expect(page.locator('.site-header + .polling-notice')).toBeVisible();
  await expect(notices).toHaveCount(1);
  await expect.poll(() => page.locator('.polling-notice').count()).toBe(1);
  failing = false;
  await page
    .locator('.site-header + .polling-notice')
    .getByRole('button', { name: 'Try again' })
    .click();
  await expect(page.locator('.site-header + .polling-notice')).toHaveCount(0);
  await expect(page.locator('main .polling-notice')).toBeVisible();
  await notices.getByRole('button', { name: 'Try again' }).click();
  await expect(notices).toHaveCount(0);
  await page.clock.fastForward(60_000);
  await expect(notices).toHaveCount(0);
});

test('player filters retain keyboard focus across URL changes and history', async ({ page }) => {
  await page.goto('/players');
  const position = page.getByRole('combobox', { name: 'Position', exact: true });
  await position.focus();
  await position.selectOption('SS');
  await expect(position).toBeFocused();
  await expect(page).toHaveURL(/position=SS/);
  await page.goBack();
  await expect(position).toHaveValue('');
  await page.goForward();
  await expect(position).toHaveValue('SS');
});

test('cold home defers portrait assets and measures first portrait under CPU throttling', async ({
  page,
}, testInfo) => {
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const assets: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') assets.push(request.url());
  });
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Scores', exact: true })).toBeVisible();
    const homeAssets = [...assets];
    expect(homeAssets.some((url) => /catalog-.*\.js/.test(url))).toBe(false);
    const start = Date.now();
    await page.goto('/exhibition/portraits');
    await expect(page.locator('svg.player-portrait').first()).toBeVisible();
    expect(assets.some((url) => /catalog-.*\.js/.test(url))).toBe(true);
    const firstPortraitMs = Date.now() - start;
    const fingerprint = await page.evaluate(async () => {
      const value = await (await fetch('/api/teams')).json();
      const start = performance.now();
      for (let i = 0; i < 100; i++) JSON.stringify(value);
      return {
        bytes: JSON.stringify(value).length,
        iterations: 100,
        ms: performance.now() - start,
      };
    });
    await testInfo.attach('cold-load-measurements', {
      body: JSON.stringify({
        cpuThrottle: 4,
        homeAssets: homeAssets.length,
        firstPortraitMs,
        fingerprint,
      }),
      contentType: 'application/json',
    });
  } finally {
    await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await session.detach();
  }
});
