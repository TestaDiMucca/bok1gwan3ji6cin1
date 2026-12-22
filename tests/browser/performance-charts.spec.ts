import { expect, test } from '@playwright/test';

test('team and league performance charts show recorded series', async ({ page }) => {
  await page.route('**/teams/north-1/timeline*', (route) =>
    route.fulfill({
      ...(new URL(route.request().url()).searchParams.get('phase') === 'postseason' && {
        json: [],
      }),
      ...(new URL(route.request().url()).searchParams.get('phase') !== 'postseason' && {
        json: [
          {
            game: 1,
            scored: 5,
            allowed: 2,
            margin: 3,
            opponent: { id: 'north-2', name: 'North Two' },
          },
          {
            game: 2,
            scored: 6,
            allowed: 6,
            margin: -3,
            opponent: { id: 'north-3', name: 'North Three' },
          },
        ],
      }),
    }),
  );
  await page.goto('/teams/north-1?league=continental&tab=performance');
  await expect(page.getByRole('img', { name: 'Runs scored and allowed' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Win margin' })).toBeVisible();
  const runs = page.locator('.stat-chart').filter({ hasText: 'Runs scored and allowed' });
  const margin = page.locator('.stat-chart').filter({ hasText: 'Win margin' });
  const runsBox = await runs.boundingBox();
  const marginBox = await margin.boundingBox();
  if (runsBox && marginBox && runsBox.x !== marginBox.x) {
    expect(runsBox.height).toBeCloseTo(marginBox.height, 0);
  }
  await expect(page.getByRole('button', { name: 'Postseason', exact: true })).toBeDisabled();
  await page.getByRole('slider', { name: 'Runs scored and allowed' }).focus();
  await expect(page.getByRole('tooltip')).toContainText('Runs scored');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tooltip')).toContainText('vs. North Three');
  await expect(page.getByText('Chart data', { exact: true })).toHaveCount(0);
  await page.route('**/win-timeline*', (route) =>
    route.fulfill({
      json: [
        { teamId: 'north-1', game: 1, wins: 1 },
        { teamId: 'north-2', game: 1, wins: 0 },
      ],
    }),
  );
  await page.goto('/league/standings');
  await expect(page.getByRole('img', { name: 'Wins over season' })).toBeVisible();
});
