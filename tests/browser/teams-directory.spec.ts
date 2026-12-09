import { expect, test } from '@playwright/test';

test('teams are grouped by league and division, with identity and season details', async ({
  page,
}) => {
  await page.goto('/teams');
  await expect(page.getByRole('heading', { name: 'Teams', level: 1 })).toBeVisible();
  const league = page.getByRole('region', { name: 'Continental Baseball League' });
  const division = league.getByRole('region', { name: 'North' });
  const card = division.locator('a[href="/leagues/continental/teams/north-1"]');
  await expect(card).toBeVisible();
  await expect(card.locator('.portrait-sample-mark')).toBeVisible();
  await expect(card.getByRole('img', { name: /^Team colors:/ })).toBeVisible();
  await expect(card.getByText('Record', { exact: true })).toBeVisible();
  await expect(card.getByText('Division', { exact: true })).toBeVisible();
  await expect(card.getByText('Home city', { exact: true })).toBeVisible();
  await card.focus();
  await expect(card).toBeFocused();
  await card.press('Enter');
  await expect(page).toHaveURL('/leagues/continental/teams/north-1');
  await page.goto('/teams');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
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
