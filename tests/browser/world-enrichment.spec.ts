import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { hashPassword } from '#server/application/management/passwords';
async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'world-enrichment-browser-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short' });
  const password = 'world administration test password';
  const hash = await hashPassword(password);
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
  ).run(hash);
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  return { app, url, directory, password };
}
test('admin creates, switches, pauses and deletes a cities-only world and generates mapped/abroad players', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/manage`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill(world.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
    await page.goto(`${world.url}/admin`);
    await page.getByRole('button', { name: 'Create world', exact: true }).click();
    const create = page.getByRole('dialog');
    await create.getByLabel('World name').fill('New Universe');
    await create.getByLabel('Generation seed').fill('92');
    await create.getByRole('button', { name: 'Create world', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'Confirm world map' });
    await expect(
      confirmation.getByRole('checkbox', {
        name: 'Generate additional cities automatically',
      }),
    ).toBeChecked();
    await confirmation.getByRole('button', { name: 'Create world', exact: true }).click();
    await expect(page).toHaveURL(/\/worlds\/[a-f0-9-]+\/manage\/world$/);
    await expect(page.locator('.site-world-label')).toContainText('New Universe');
    await expect(page.locator('.site-world-label svg')).toBeVisible();
    const id = new URL(page.url()).pathname.split('/')[2];
    const prefix = `${world.url}/api/worlds/${id}`;
    expect(await (await page.request.get(`${prefix}/leagues`)).json()).toEqual([]);
    await page.getByRole('button', { name: 'Pause world', exact: true }).click();
    await expect(page.getByText('Paused', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Resume world', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Resume world', exact: true }).click();
    const session = await (await page.request.get(`${prefix}/manage/session`)).json();
    const headers = { origin: world.url, 'x-csrf-token': session.csrf };
    const settings = await (await page.request.get(`${prefix}/manage/world`)).json();
    expect(
      (
        await page.request.put(`${prefix}/manage/world`, {
          headers,
          data: { ...settings, abroadShare: 1 },
        })
      ).ok(),
    ).toBe(true);
    const draft = await page.request.post(`${prefix}/manage/players`, {
      headers,
      data: { role: 'batter', firstName: 'Foreign', lastName: 'Player' },
    });
    expect(draft.ok()).toBe(true);
    const profile = (await draft.json()).profile;
    expect(profile.birthplace.kind).toBe('abroad');
    expect(profile.hometown).toBeUndefined();
    await page.goto(`${world.url}/worlds/${id}/players/${profile.id}`);
    await expect(page.getByText(profile.birthplace.placeName, { exact: true })).toBeVisible();
    await expect(
      page.getByRole('link', { name: profile.birthplace.placeName, exact: true }),
    ).toHaveCount(0);
    const current = await (await page.request.get(`${prefix}/manage/world`)).json();
    expect(
      (
        await page.request.put(`${prefix}/manage/world`, {
          headers,
          data: { ...current, abroadShare: 0 },
        })
      ).ok(),
    ).toBe(true);
    const bulk = await (await page.request.get(`${prefix}/manage/players/bulk?count=4`)).json();
    expect(bulk.players).toHaveLength(4);
    expect(
      bulk.players.every(
        (player: { profile: { birthplace: { kind: string } } }) =>
          player.profile.birthplace.kind === 'city',
      ),
    ).toBe(true);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: /Worlds/ }).hover();
    await page.getByRole('menuitem', { name: /First World/ }).click();
    await expect(page).toHaveURL(`${world.url}/worlds/default`);
    await page.goto(`${world.url}/worlds/${id}/manage/world`);
    await page.getByRole('button', { name: 'Delete world', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('ALL data');
    await dialog.getByLabel('Type the world name').fill('wrong');
    await dialog.getByRole('button', { name: 'Delete world', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Type the world name');
    await dialog.getByLabel('Type the world name').fill('New Universe');
    await dialog.getByRole('button', { name: 'Delete world', exact: true }).click();
    await expect(page).toHaveURL(`${world.url}/worlds/default/manage`);
    expect((await page.request.get(`${prefix}/world`)).status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'New Universe', exact: true })).toHaveCount(0);
    await page.goto(`${world.url}/admin`);
    await page.getByRole('button', { name: 'Create world', exact: true }).click();
    const createAnother = page.getByRole('dialog');
    await createAnother.getByLabel('World name').fill('Quiet Universe');
    await createAnother.getByLabel('Generation seed').fill('93');
    await createAnother.getByRole('button', { name: 'Create world', exact: true }).click();
    const quietConfirmation = page.getByRole('dialog', { name: 'Confirm world map' });
    await quietConfirmation
      .getByRole('checkbox', { name: 'Generate additional cities automatically' })
      .uncheck();
    await quietConfirmation.getByRole('button', { name: 'Create world', exact: true }).click();
    await expect(page).toHaveURL(/\/worlds\/[a-f0-9-]+\/manage\/world$/);
    const quietId = new URL(page.url()).pathname.split('/')[2];
    const quietWorld = await (
      await page.request.get(`${world.url}/api/worlds/${quietId}/world`)
    ).json();
    expect(quietWorld.cities).toEqual([]);
  } finally {
    await page.close();
    await world.app.close();
    rmSync(world.directory, { recursive: true, force: true });
  }
});
