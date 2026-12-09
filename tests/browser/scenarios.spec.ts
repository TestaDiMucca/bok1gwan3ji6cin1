import { expect, test } from '@playwright/test';

test('each featured exhibition play can start independently and shows its fielding outcome', async ({
  page,
}) => {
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
    if (id === 'double-play') {
      const field = page.getByRole('region', { name: 'On the field' });
      await expect(field.getByRole('status', { name: 'Play result on the field' })).toHaveText(
        'Double play',
      );
      await expect(page.locator('.scorebug-team abbr').first()).toHaveCSS(
        'background-color',
        'rgb(40, 92, 114)',
      );
      const fielder = field.locator('.fielder:visible').first();
      const tooltip = fielder.locator('.fielder-tooltip');
      await expect(fielder).toHaveCSS('user-select', 'none');
      await expect(tooltip).toBeHidden();
      await expect(tooltip).not.toBeEmpty();
      await fielder.hover();
      await expect(tooltip).toBeVisible();
    }
    if (id === 'cutoff-hold')
      await expect(page.locator('.fielder-motion .fielder-covering').first()).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Play scenarios' })
      .click();
  }
});

test('the emergency lineup scenario announces both defensive moves in extra innings', async ({
  page,
}) => {
  await page.goto('/exhibition/scenarios');
  await page.getByRole('link', { name: 'Emergency lineup in extra innings' }).click();
  await page.getByRole('button', { name: 'Start scenario' }).click();
  await expect(
    page.getByText('Niko Sato moves to P · Position player pitching', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Theo Reed moves to 2B', { exact: true }).last()).toBeVisible();
});
