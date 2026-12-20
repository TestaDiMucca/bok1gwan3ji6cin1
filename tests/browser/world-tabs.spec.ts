import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import type { CivicMapFigure } from '#models/world/civic';

test('opens a civic profile from the world and city views', async ({ page }) => {
  const app = buildApp({ webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)) });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  try {
    const figures = (await (
      await page.request.get(`${url}/api/world/civic`)
    ).json()) as CivicMapFigure[];
    const figure = figures[0];
    await page.goto(`${url}/world`);
    const borders = page.getByRole('switch', { name: 'Show region borders' });
    await borders.click();
    await expect(borders).toBeChecked();
    await page.getByRole('tab', { name: 'Cities' }).click();
    await page.getByRole('searchbox', { name: 'Search cities' }).fill('no-city-matches-this');
    await expect(page.getByText('No cities match your filters.')).toBeVisible();
    await page.getByRole('tab', { name: 'Civic figures' }).click();
    await page.getByRole('link', { name: figure.name, exact: true }).last().click();
    await expect(page).toHaveURL(new RegExp(`/civic/${figure.id}$`));
    await expect(
      page.getByRole('heading', { name: figure.name, exact: true, level: 1 }),
    ).toBeVisible();
    const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(breadcrumb.getByRole('link', { name: 'World map' })).toHaveAttribute(
      'href',
      /\/world$/,
    );
    await expect(breadcrumb.getByRole('link', { name: 'Civic figures' })).toHaveAttribute(
      'href',
      /tab=civic/,
    );
    await page.goto(`${url}/cities/${figure.cityId}`);
    const card = page
      .locator('.civic-card')
      .filter({ has: page.getByRole('link', { name: figure.name, exact: true }) });
    await expect(card).toBeVisible();
    await expect(card.getByText('Favorite players')).toHaveCount(0);
    await card.getByRole('link', { name: figure.name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/civic/${figure.id}$`));
  } finally {
    await app.close();
  }
});
