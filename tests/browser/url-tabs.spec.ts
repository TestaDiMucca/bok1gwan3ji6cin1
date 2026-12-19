import { expect, test } from '@playwright/test';

test('team tabs can be linked and restored through browser history', async ({ page }) => {
  await page.goto('/teams/north-1?league=continental&tab=performance');
  const navigation = page.getByRole('navigation', { name: 'Team sections' });
  const performance = navigation.getByRole('link', { name: 'Performance' });
  const transactions = navigation.getByRole('link', { name: 'Office' });
  await expect(performance).toHaveAttribute('aria-current', 'page');
  await transactions.click();
  await expect(page).toHaveURL(/league=continental&tab=office/);
  await page.goBack();
  await expect(performance).toHaveAttribute('aria-current', 'page');
  await page.goForward();
  await expect(transactions).toHaveAttribute('aria-current', 'page');
  await page.reload();
  await expect(transactions).toHaveAttribute('aria-current', 'page');
  await performance.press('Enter');
  await expect(performance).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/tab=performance/);
});

test('schedule tabs preserve filters and leave the playoffs view', async ({ page }) => {
  await page.goto('/league/schedule?panel=playoffs&team=north-1');
  const schedule = page.getByRole('tablist', { name: 'Schedule' });
  await expect(schedule.getByRole('tab', { name: 'Playoffs' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await schedule.getByRole('tab', { name: 'Upcoming' }).click();
  await expect(page).toHaveURL(/team=north-1/);
  await expect(page).toHaveURL(/view=upcoming/);
  await expect(page).not.toHaveURL(/panel=playoffs/);
  await page.goBack();
  await expect(schedule.getByRole('tab', { name: 'Playoffs' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('statistics tabs restore independently', async ({ page }) => {
  await page.goto('/stats?view=teams&discipline=pitching');
  await expect(page.getByRole('tab', { name: 'Team', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const pitching = page.getByRole('tab', { name: 'Pitching', exact: true });
  await expect(pitching).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Hitting', exact: true }).click();
  await expect(page).toHaveURL(/view=teams/);
  await expect(page).toHaveURL(/discipline=hitting/);
  await page.goBack();
  await expect(pitching).toHaveAttribute('aria-selected', 'true');
});
