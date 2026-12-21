import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import {
  addCatalogWorld,
  ensureDefaultWorld,
  openWorldCatalog,
  worldDirectory,
} from '#server/world/lifecycle/catalog';
import { hashPassword } from '#server/application/management/passwords';

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-world-browser-'));
  try {
    const first = openLeagueDatabase(directory);
    initializeLeague(first, { seed: 81, preset: 'short' });
    const hash = await hashPassword('world editor password');
    first
      .prepare(
        "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('host','host',?,'admin',0),('editor','editor',?,'editor',0)",
      )
      .run(hash, hash);
    const catalog = openWorldCatalog(directory);
    ensureDefaultWorld(catalog, first);
    const second = addCatalogWorld(catalog, 'Second World', 92);
    const other = openLeagueDatabase(worldDirectory(directory, second));
    initializeLeague(other, { seed: 92, preset: 'short' });
    for (const [db, name, color] of [
      [first, 'First World', '#123456'],
      [other, 'Second World', '#abcdef'],
    ] as const) {
      db.prepare('UPDATE world_settings SET name=?').run(name);
      db.prepare(
        "UPDATE players SET player=json_set(player,'$.firstName',?,'$.lastName','Anchor','$.name',?) WHERE id='north-1-b1'",
      ).run(name, `${name} Anchor`);
      db.prepare(
        "INSERT INTO artwork(id,kind,svg,name,colors,bytes) VALUES('same-art','logo',?,'same.svg','[]',100)",
      ).run(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/></svg>`,
      );
      db.exec(
        "UPDATE leagues SET logo_id='same-art'; UPDATE season_league_branding SET logo_id='same-art'",
      );
    }
    first.close();
    other.close();
    catalog.close();
    const app = buildApp({
      dataDirectory: directory,
      webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
    });
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    return {
      app,
      url,
      id: second.id,
      async close() {
        await app.close();
        rmSync(directory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

test('two tabs keep world-scoped cards, deep links and colliding artwork separate', async ({
  page,
  context,
}) => {
  const world = await fixture();
  const other = await context.newPage();
  try {
    await page.goto(`${world.url}/worlds/default/players?letter=A`);
    await other.goto(`${world.url}/worlds/${world.id}/players?letter=A`);
    const firstCard = page.locator('.player-card-link').filter({ hasText: 'First World Anchor' });
    const otherCard = other.locator('.player-card-link').filter({ hasText: 'Second World Anchor' });
    await expect(firstCard).toBeVisible();
    await expect(otherCard).toBeVisible();
    await expect(firstCard).toHaveAttribute('href', '/worlds/default/player/north-1-b1');
    await expect(otherCard).toHaveAttribute('href', `/worlds/${world.id}/player/north-1-b1`);
    await firstCard.click();
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'First World Anchor', exact: true }),
    ).toBeVisible();
    await expect(otherCard).toBeVisible();
    await page.goto(`${world.url}/worlds/default/leagues`);
    await other.goto(`${world.url}/worlds/${world.id}/leagues`);
    await expect(page.locator('img[src*="same-art"]').first()).toHaveAttribute(
      'src',
      /\/api\/worlds\/default\/artwork\/same-art/,
    );
    await expect(other.locator('img[src*="same-art"]').first()).toHaveAttribute(
      'src',
      new RegExp(`/api/worlds/${world.id}/artwork/same-art`),
    );
    expect(
      await (await page.request.get(`${world.url}/api/worlds/default/artwork/same-art`)).text(),
    ).toContain('#123456');
    expect(
      await (await page.request.get(`${world.url}/api/worlds/${world.id}/artwork/same-art`)).text(),
    ).toContain('#abcdef');
  } finally {
    await other.close();
    await world.close();
  }
});

test('an imported editor signs in once and cannot edit a world without a grant', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/manage`);
    await page.getByLabel('Username').fill('editor');
    await page.getByLabel('Password', { exact: true }).fill('world editor password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(`${world.url}/worlds/default/manage`);
    await expect(page.getByRole('heading', { name: 'Manage', exact: true })).toBeVisible();
    await page.goto(`${world.url}/worlds/${world.id}/manage`);
    await expect(page.getByRole('alert')).toHaveText(
      'You do not have editor access to this world.',
    );
    await page.goto(`${world.url}/worlds/default/manage`);
    await expect(page.getByRole('heading', { name: 'Manage', exact: true })).toBeVisible();
  } finally {
    await world.close();
  }
});

test('creates a world without an unload prompt when no map is uploaded', async ({ page }) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/manage`);
    await page.getByLabel('Username').fill('host');
    await page.getByLabel('Password', { exact: true }).fill('world editor password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
    await page.goto(`${world.url}/admin`);
    await page.getByRole('button', { name: 'Create world', exact: true }).click();
    const creation = page.getByRole('dialog');
    await creation.getByLabel('World name').fill('New World');
    let unloadPrompts = 0;
    page.on('dialog', (prompt) => {
      if (prompt.type() === 'beforeunload') unloadPrompts++;
      void prompt.accept();
    });
    await creation.getByRole('button', { name: 'Create world', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Confirm world map' })
      .getByRole('button', { name: 'Create world', exact: true })
      .click();
    await expect(page).toHaveURL(/\/worlds\/[a-f0-9-]+\/manage\/world$/);
    expect(unloadPrompts).toBe(0);
  } finally {
    await page.close();
    await world.close();
  }
});

for (const width of [390, 1280]) {
  test(`creates a world with a reviewed SVG map at ${width}px`, async ({ page }) => {
    const world = await fixture();
    try {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${world.url}/manage`);
      await page.getByLabel('Username').fill('host');
      await page.getByLabel('Password', { exact: true }).fill('world editor password');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
      await page.goto(`${world.url}/admin`);
      await page.getByRole('button', { name: 'Create world', exact: true }).click();
      const creation = page.getByRole('dialog');
      await creation.getByLabel('World name').fill('SVG World');
      await expect(creation.getByText('Custom SVG map requirements')).toBeVisible();
      const mapOption = creation.getByLabel('World map SVG (optional)');
      const requirements = creation.getByText('Custom SVG map requirements');
      expect((await requirements.boundingBox())!.y).toBeGreaterThanOrEqual(
        (await mapOption.boundingBox())!.y + (await mapOption.boundingBox())!.height,
      );
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g id="land"><polygon points="10,10 950,10 950,470 10,470"/></g><g id="decoration"><circle cx="200" cy="100" r="10" fill="#123456"/></g></svg>`;
      await creation.getByLabel('World map SVG (optional)').setInputFiles({
        name: 'invalid.svg',
        mimeType: 'image/svg+xml',
        buffer: Buffer.from('<svg/>'),
      });
      await expect(creation.getByRole('alert')).toBeVisible();
      await expect(creation.getByRole('button', { name: 'Create world' })).toBeDisabled();
      await creation
        .getByLabel('World map SVG (optional)')
        .setInputFiles({ name: 'map.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
      await expect(creation.getByRole('img', { name: 'World map preview' })).toBeVisible();
      expect(
        (await creation.getByRole('img', { name: 'World map preview' }).boundingBox())!.y,
      ).toBeGreaterThanOrEqual(
        (await mapOption.boundingBox())!.y + (await mapOption.boundingBox())!.height,
      );
      await expect(creation.getByText('Custom SVG map requirements')).toHaveCount(0);
      await expect(
        creation
          .getByRole('img', { name: 'World map preview' })
          .locator('polygon[vector-effect="non-scaling-stroke"]'),
      ).toHaveCount(1);
      await creation.getByRole('button', { name: 'Create world' }).click();
      const dialog = page.getByRole('dialog', { name: 'Confirm world map' });
      await expect(dialog).toBeVisible();
      const confirmation = dialog.getByRole('img', { name: 'World map' });
      await expect(confirmation.locator('polygon[vector-effect="non-scaling-stroke"]')).toHaveCount(
        1,
      );
      await expect(confirmation.locator('circle')).toHaveCount(1);
      const bounds = await confirmation.boundingBox();
      expect(bounds).toBeTruthy();
      const point = { x: (bounds!.width * 200) / 960, y: (bounds!.height * 100) / 480 };
      await confirmation.click({ position: point });
      const popover = dialog.getByRole('group', { name: 'Add city' });
      await expect(popover).toBeVisible();
      await dialog
        .getByText('Select land on the map to add cities before creating the world.')
        .click();
      await expect(popover).toHaveCount(0);
      await confirmation.click({ position: point });
      await popover.getByRole('button', { name: 'Add city' }).click();
      await popover.getByLabel('City name').fill('New Haven');
      await popover.getByLabel('City rank').selectOption({ label: 'City' });
      await popover.getByRole('button', { name: 'Add city' }).click();
      await expect(
        dialog.getByRole('listitem').getByText('New Haven', { exact: true }),
      ).toBeVisible();
      let unloadPrompts = 0;
      page.on('dialog', (prompt) => {
        if (prompt.type() === 'beforeunload') unloadPrompts++;
        void prompt.accept();
      });
      await dialog.getByRole('button', { name: 'Create world' }).click();
      await expect(dialog).not.toBeVisible();
      await expect(page).toHaveURL(/\/worlds\/[a-f0-9-]+\/manage\/world$/);
      expect(unloadPrompts).toBe(0);
      const worldId = new URL(page.url()).pathname.split('/')[2];
      const worldData = await (
        await page.request.get(`${world.url}/api/worlds/${worldId}/world`)
      ).json();
      expect(worldData.cities).toHaveLength(45);
      expect(worldData.cities).toContainEqual(
        expect.objectContaining({ name: 'New Haven', tier: 'lowerLevel' }),
      );
      await expect(page.locator('.world-map circle[fill="#123456"]')).toHaveCount(1);
      await page.reload();
      await expect(page.locator('.world-map circle[fill="#123456"]')).toHaveCount(1);
    } finally {
      await page.close();
      await world.close();
    }
  });
}
