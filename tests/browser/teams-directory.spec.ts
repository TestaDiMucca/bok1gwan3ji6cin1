import { expect, test } from '@playwright/test';

test('teams are grouped by league and division, with identity and season details', async ({
  page,
}) => {
  await page.goto('/teams');
  await expect(page.getByRole('heading', { name: 'Teams', level: 1 })).toBeVisible();
  const league = page.getByRole('region', { name: 'Continental Baseball League' });
  const division = league.getByRole('region', { name: 'North' });
  const card = division.locator('a[href^="/teams/north-1"]');
  await expect(card).toBeVisible();
  await expect(card.locator('.portrait-sample-mark')).toBeVisible();
  await expect(card.getByRole('img', { name: /^Team colors:/ })).toBeVisible();
  await expect(card.getByText('Record', { exact: true })).toBeVisible();
  await expect(card.getByText('Division', { exact: true })).toBeVisible();
  await expect(card.getByText('Home city', { exact: true })).toBeVisible();
  await card.focus();
  await expect(card).toBeFocused();
  await card.press('Enter');
  await expect(page).toHaveURL(/\/teams\/north-1(?:\?|$)/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const manager = page.getByRole('region', { name: 'Manager' });
  await expect(manager.locator('.team-manager-identity .player-portrait')).toBeVisible();
  await expect(manager.locator('.team-manager-identity')).toHaveAttribute('href', /\/managers\//);
  await expect(manager.getByText('Tactical change stats')).toBeVisible();
  await expect(manager.getByText('Lineup changes')).toBeVisible();
  await expect(manager.getByText('Rotation changes')).toBeVisible();
  await expect(manager.getByText('Substitutions')).toBeVisible();
  await expect(manager.getByText('In-game tactics')).toBeVisible();
  await expect(page.locator('.league-sections').last().locator(':scope > *').last()).toHaveClass(
    /team-manager/,
  );
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/teams');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('league team and player links open their standalone pages and old links redirect', async ({
  page,
}) => {
  await page.goto('/leagues/continental/teams');
  const team = page.locator('a[href^="/teams/north-1"]').first();
  await team.click();
  await expect(page).toHaveURL(/\/teams\/north-1(?:\?|$)/);
  const player = page.locator('a[href^="/player/north-1-"]').first();
  await expect(player).toBeVisible();
  await player.click();
  await expect(page).toHaveURL(/\/player\/north-1-/);
  await page.goto('/leagues/continental/teams/north-1?season=1');
  await expect(page).toHaveURL(/\/teams\/north-1\?season=1&league=continental$/);
  await page.goto('/leagues/continental/players/north-1-b1');
  await expect(page).toHaveURL('/player/north-1-b1');
});

test('the teams page handles empty and failed reads', async ({ page }) => {
  await page.route('**/api/teams', (route) => route.fulfill({ json: [] }));
  await page.goto('/teams');
  await expect(page.getByText('No teams are available yet.')).toBeVisible();
  await page.unroute('**/api/teams');
  await page.route('**/api/teams', (route) => route.fulfill({ status: 500, json: {} }));
  await page.reload();
  await expect(page.getByText('The teams could not be loaded.')).toBeVisible();
});

test('new teams display a pending indicator', async ({ page }) => {
  await page.route('**/api/teams', async (route) => {
    const response = await route.fetch();
    const leagues = await response.json();
    leagues[0].divisions[0].teams[0].pending = true;
    await route.fulfill({ response, json: leagues });
  });
  await page.goto('/teams');
  const indicator = page.getByRole('img', { name: 'pending' });
  await expect(indicator).toBeVisible();
  await indicator.hover();
  await expect(page.getByRole('tooltip')).toHaveText('pending');
});

test('a manager profile opens from a team and shows available records', async ({ page }) => {
  await page.goto('/teams/north-1?league=continental');
  const manager = page.getByRole('region', { name: 'Manager' });
  const link = manager.locator('.team-manager-identity');
  await expect(link).toBeVisible();
  const managerName = await link.locator('strong').innerText();
  await link.click();
  await expect(page).toHaveURL(/\/managers\//);
  await expect(page.getByRole('heading', { level: 1, name: managerName })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Career' })).toBeVisible();
});

test('the team manager section stays aligned on wide and narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/teams/north-1?league=continental');
  const section = page.getByRole('region', { name: 'Manager' });
  const identity = section.locator('.team-manager-identity');
  const statistics = section.locator('.team-manager-statistics');
  await expect(identity).toBeVisible();
  const left = await identity.boundingBox();
  const right = await statistics.boundingBox();
  expect(left).not.toBeNull();
  expect(right).not.toBeNull();
  expect(right!.x - (left!.x + left!.width)).toBeLessThanOrEqual(24);
  expect(Math.abs(right!.y - left!.y)).toBeLessThanOrEqual(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(statistics).toBeVisible();
  const mobileIdentity = await identity.boundingBox();
  const mobileStats = await statistics.boundingBox();
  expect(mobileStats!.y).toBeGreaterThanOrEqual(mobileIdentity!.y + mobileIdentity!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
