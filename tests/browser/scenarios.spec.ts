import { expect, test } from '@playwright/test';

test('each featured exhibition play can start independently and shows its fielding outcome', async ({ page }) => {
  await page.goto('/exhibition');
  await page.getByRole('link', { name: 'Play scenarios' }).click();
  await expect(page.getByRole('heading', { name: 'Play scenarios' })).toBeVisible();

  const featured = [
    ['double-play', /SS → 2B → 1B.*2 outs recorded/],
    ['advancing-groundout', /2B → 1B.*Runner scores/],
    ['cutoff-hold', /RF → 2B.*Runner held.*Coverage/],
    ['outfield-assist', /LF → 3B → C.*Outfield assist/],
  ] as const;
  for (const [id, description] of featured) {
    await page.locator(`a[href="/exhibition/scenarios/${id}"]`).click();
    const start = page.getByRole('button', { name: 'Start scenario' });
    await expect(start).toBeEnabled();
    await start.click();
    await expect(page.locator('.fielding-credit')).toContainText(description);
    if (id === 'cutoff-hold') await expect(page.locator('.fielder-motion .fielder-covering').first()).toBeVisible();
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Play scenarios' }).click();
  }
});
