import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';

test('city streets follow lighting choices and admins can edit businesses', async ({ page }) => {
  const app = buildApp({ webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)) });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  try {
    const world = await (await page.request.get(url + '/api/world')).json();
    const city = world.cities[0];
    const cityDetail = await (await page.request.get(url + '/api/cities/' + city.id)).json();
    await page.goto(url + '/cities/' + city.id);
    await expect(page.getByRole('heading', { name: 'Establishments' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: `Local economy (${cityDetail.businessCount})` }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Local economy' }).click();
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('World map');
    await expect(page.getByRole('img', { name: 'Local business street' })).toBeVisible();
    const roof = page.locator('.city-storefronts > svg').first().locator('path').first();
    const shape = await roof.getAttribute('d');
    await page.getByLabel('Lighting').selectOption('night');
    await expect(roof).toHaveAttribute('d', shape!);
    const glass = page.locator('.city-storefronts [data-window-glow] .street-glass').first();
    await expect(glass).toHaveCSS('filter', /drop-shadow/);
    await expect(page.locator('.city-storefronts')).toHaveCSS('user-select', 'none');
    await page.getByLabel('Lighting').selectOption('daylight');
    await expect(page.locator('.city-storefronts [data-window-glow]')).toHaveCount(0);
    await expect(roof).toHaveAttribute('d', shape!);
    await page.setViewportSize({ width: 390, height: 844 });
    const street = page.locator('.city-street');
    expect(await street.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
      await street.evaluate((element) => element.clientWidth),
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await page.goto(url + '/manage/world/cities/' + city.id);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('city economy test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByRole('button', { name: 'Manage city events' }).click();
    const events = page.getByRole('dialog', { name: 'City events', exact: true });
    await events.getByLabel('Event name').fill('Station festival');
    await events.getByLabel('Date', { exact: true }).fill('2040-06-12');
    await events.getByRole('button', { name: 'Add event' }).click();
    await expect(events.getByText('Station festival', { exact: true })).toBeVisible();
    await page.goto(url + '/cities/' + city.id);
    const calendar = page.getByRole('region', { name: 'City events', exact: true });
    await expect(calendar.getByText('Station festival', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Recent attendance' })).toHaveCount(0);
    await page.goto(url + '/manage/world/cities/' + city.id);
    await page.getByRole('button', { name: 'Manage city events' }).click();
    page.once('dialog', (dialog) => void dialog.accept());
    await events.getByRole('button', { name: 'Cancel event', exact: true }).click();
    await expect(events.getByText('Cancelled', { exact: true })).toBeVisible();
    await events.getByRole('button', { name: 'Close editor' }).click();
    await page.getByRole('button', { name: 'Add business', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add business' });
    await dialog.getByLabel('Business name').fill('Harbor Books');
    await dialog.getByLabel('Sector').selectOption('books');
    await dialog.getByLabel('SVG banner').setInputFiles({
      name: 'banner.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#369"/></svg>',
      ),
    });
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByRole('button', { name: /Businesses \(/ }).click();
    await expect(page.getByRole('button', { name: 'Edit Harbor Books' })).toBeVisible();
    await page.goto(url + '/cities/' + city.id + '/economy');
    await expect(page.getByText('Harbor Books', { exact: true }).last()).toBeVisible();
    await page.goto(url + '/cities/' + city.id);
    await page.getByRole('button', { name: 'Actions for ' + city.name }).click();
    page.once('dialog', (dialog) => void dialog.accept());
    const regenerated = page.waitForResponse(
      (response) =>
        response.url().endsWith('/economy/regenerate') && response.request().method() === 'POST',
    );
    await page.getByRole('menuitem', { name: 'Regenerate businesses' }).click();
    expect((await regenerated).ok()).toBe(true);
    await page.goto(url + '/manage/world/cities/' + city.id);
    await expect(page.getByRole('button', { name: 'Regenerate businesses' })).toBeVisible();
    page.once('dialog', (dialog) => void dialog.accept());
    const managedRegeneration = page.waitForResponse(
      (response) =>
        response.url().endsWith('/economy/regenerate') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Regenerate businesses' }).click();
    expect((await managedRegeneration).ok()).toBe(true);
    await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
  }
});
