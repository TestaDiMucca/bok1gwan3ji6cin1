import { expect, test } from '@playwright/test';

test('header indicates maintenance mode on sign-in and hides it in normal mode', async ({
  page,
}) => {
  let maintenanceMode = true;
  await page.route('**/api/status', (route) => route.fulfill({ json: { maintenanceMode } }));
  await page.goto('/sign-in');
  const brand = page.locator('.site-wordmark');
  await expect(brand.getByRole('img', { name: 'Maintenance mode' })).toBeVisible();
  await expect(brand).toHaveText(/^The Baseball/);
  maintenanceMode = false;
  const statusResponse = page.waitForResponse('**/api/status');
  await page.reload();
  await statusResponse;
  await expect(brand.getByLabel('Maintenance mode')).toHaveCount(0);
});

test('header reports an unavailable application status and allows retry', async ({ page }) => {
  let unavailable = true;
  await page.route('**/api/status', (route) =>
    unavailable
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: { maintenanceMode: true } }),
  );
  await page.goto('/sign-in');
  await expect(page.getByRole('alert')).toContainText(
    'The application status could not be loaded.',
  );
  unavailable = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.site-wordmark').getByLabel('Maintenance mode')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

for (const width of [390, 1280]) {
  test(`spectator pages share a focusable page layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    for (const path of [
      '/',
      '/leagues',
      '/league',
      '/teams',
      '/players',
      '/world',
      '/exhibition',
      '/exhibition/scenarios',
      '/exhibition/tournament',
      '/exhibition/portraits',
    ]) {
      await page.evaluate((url) => {
        window.history.pushState({}, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, path);
      const main = page.locator('main#main-content');
      await expect(main).toHaveCount(1);
      await expect(main).toHaveClass(/layout-page/);
      await expect(main.locator('header.layout-header h1')).toBeVisible();
      await main.focus();
      await expect(main).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
  });
}

test('exhibition navigation is available in the More dropdown', async ({ page }) => {
  await page.goto('/exhibition');
  const navigation = page.getByRole('navigation', { name: 'Site' });
  await expect(navigation.locator('.site-utility')).toHaveText([
    'Leagues',
    'Players',
    'Teams',
    'World',
    'Stats',
  ]);
  await expect(navigation.getByRole('link', { name: 'Exhibition' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Exhibition tournament' })).toHaveCount(0);

  await navigation.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menuitem', { name: 'Exhibition' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const exhibitionTrigger = page.getByRole('menuitem', { name: 'Exhibition' });
  await exhibitionTrigger.hover();
  const single = page.getByRole('menuitem', { name: 'Single', exact: true });
  const tournament = page.getByRole('menuitem', { name: 'Tournament', exact: true });
  await expect(single).toHaveAttribute('href', '/exhibition');
  await expect(tournament).toHaveAttribute('href', '/exhibition/tournament');
  await tournament.click();
  await expect(page).toHaveURL('/exhibition/tournament');
  await expect(page.getByRole('heading', { name: 'Exhibition tournament' })).toBeVisible();
  await navigation.getByRole('button', { name: 'More' }).click();
  const worldsTrigger = page.locator('.ui-dropdown-world-trigger');
  await expect(worldsTrigger).toBeVisible();
  await expect(worldsTrigger).toHaveCSS('white-space', 'nowrap');
  await worldsTrigger.hover();
  const firstWorld = page.locator('.ui-dropdown-world').first();
  await expect(firstWorld).toBeVisible();
  await expect(firstWorld).toHaveCSS('white-space', 'nowrap');
});

test('schedule tabs retain keyboard navigation within the shared layout', async ({ page }) => {
  await page.goto('/league/schedule');
  const tabs = page.getByRole('tablist', { name: 'Schedule' });
  const current = tabs.getByRole('tab', { name: 'Current' });
  const upcoming = tabs.getByRole('tab', { name: 'Upcoming' });
  await current.focus();
  await current.press('ArrowRight');
  await expect(upcoming).toBeFocused();
  await expect(upcoming).toHaveAttribute('aria-selected', 'true');
});

for (const width of [390, 1280]) {
  test(`league tabs keep a consistent breadcrumb without duplicate titles at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/league');
    const tabs = page.getByRole('navigation', { name: 'League', exact: true });
    const header = page.locator('.league-context-heading');
    let titleTop: number | undefined;
    for (const label of ['Overview', 'Teams', 'Schedule', 'Standings', 'Leaders']) {
      await tabs.getByRole('link', { name: label, exact: true }).click();
      const breadcrumb = header.getByRole('navigation', { name: 'Breadcrumb' });
      await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(label);
      await expect(breadcrumb.locator('a')).toHaveCount(0);
      await expect(tabs.getByRole('link', { name: label, exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(page.getByRole('heading', { name: label, exact: true })).toHaveCount(0);
      const y = (await header.getByRole('heading', { level: 1 }).boundingBox())!.y;
      titleTop ??= y;
      expect(y).toBeCloseTo(titleTop);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
}
