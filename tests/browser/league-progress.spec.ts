import { expect, test } from '@playwright/test';
import type { LeagueDirectoryCompletion } from '#models/league/league';

test('league cards show season progress and completion tooltips', async ({ page }) => {
  let completion: LeagueDirectoryCompletion = { kind: 'regular', played: 12, total: 162 };
  await page.route('**/api/leagues', async (route) => {
    const response = await route.fetch();
    const leagues = await response.json();
    await route.fulfill({
      response,
      json: leagues.map((league: { season: object }) => ({
        ...league,
        season: { ...league.season, completion },
      })),
    });
  });
  await page.goto('/leagues');
  const regular = page.getByRole('progressbar', { name: '12/162 games' }).first();
  await expect(regular).toHaveAttribute('aria-valuenow', '12');
  await regular.hover();
  await expect(page.getByRole('tooltip')).toHaveText('12/162 games');

  completion = { kind: 'postseason', completedRounds: 1, totalRounds: 2, round: 'final' };
  await page.reload();
  const final = page.getByRole('progressbar', { name: 'Championship · 1/2 rounds' }).first();
  await expect(final).toHaveAttribute('aria-valuemax', '2');
  await final.focus();
  await expect(page.getByRole('tooltip')).toHaveText('Championship · 1/2 rounds');

  completion = { kind: 'complete' };
  await page.reload();
  const trophy = page.getByRole('img', { name: 'Season complete' }).first();
  await trophy.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Season complete');
  await expect(page.getByRole('progressbar')).toHaveCount(0);
});
