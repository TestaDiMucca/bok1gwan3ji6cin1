import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { hashPassword } from '#server/management/passwords';
import { draftPlayer } from '#server/management/players/player-directory';

async function fixture(page: Page) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-editor-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short', mode: 'real-time', openingDate: '2099-01-01' });
  db.exec("UPDATE world_cities SET host_override='topLevel'");
  const password = 'editor browser test password';
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
  ).run(await hashPassword(password));
  const unsigned = draftPlayer(db, { role: 'batter', firstName: 'Unsigned', lastName: 'Reserve' });
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  await page.goto(`${url}/manage`);
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
  return {
    url,
    unsigned,
    async close() {
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test('dialog traps focus, restores it, protects dirty values and retains failed saves', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/leagues/continental`);
    await expect(page.getByLabel('Name', { exact: true })).toHaveCount(0);
    const edit = page.getByRole('button', { name: 'Edit League identity' });
    await edit.focus();
    await edit.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'League identity', exact: true });
    for (let i = 0; i < 15; i++) await page.keyboard.press('Tab');
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(edit).toBeFocused();
    await edit.click();
    await dialog.getByLabel('Motto', { exact: true }).fill('Retry this motto');
    page.once('dialog', (prompt) => prompt.dismiss());
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await page.route(
      '**/api/manage/leagues/continental',
      (route) =>
        route.request().method() === 'PUT'
          ? route.fulfill({ status: 409, json: { error: 'Revision changed. Refresh and retry.' } })
          : route.continue(),
      { times: 1 },
    );
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Revision changed');
    await expect(dialog.getByLabel('Motto', { exact: true })).toHaveValue('Retry this motto');
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Retry this motto', { exact: true })).toBeVisible();
    await expect(edit).toBeFocused();
  } finally {
    await world.close();
  }
});

test('division drill-in retains parent values, child values and one dialog', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/leagues/continental`);
    await page.getByRole('button', { name: 'Edit Season draft' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Generation seed', { exact: true }).fill('1234');
    await dialog.getByRole('button', { name: 'Edit Division 1' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await dialog.getByLabel('Name', { exact: true }).fill('Edited North');
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(dialog.getByLabel('Generation seed', { exact: true })).toHaveValue('1234');
    await expect(dialog.locator('span').getByText('Edited North', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Edit Division 1' }).click();
    await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Edited North');
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/^Edited North · /)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Preview calendar', exact: true })).toBeVisible();
  } finally {
    await world.close();
  }
});

test('roster drill-in saves a player without submitting the parent and preserves unsaved lineup values', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/teams/north-1`);
    await page.getByRole('button', { name: 'Edit Lineup and rotation' }).click();
    const dialog = page.getByRole('dialog');
    const slots = dialog.locator('select[name^="b"]');
    const secondId = await slots.nth(1).inputValue();
    await slots.first().selectOption(secondId);
    const child = dialog
      .locator('li')
      .first()
      .getByRole('button', { name: /^Edit / });
    await child.click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await dialog.getByLabel('Nickname', { exact: true }).fill('Nested nickname');
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(slots.first()).toHaveValue(secondId);
    await child.click();
    await expect(dialog.getByLabel('Nickname', { exact: true })).toHaveValue('Nested nickname');
    const rosterWrites: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && request.url().endsWith('/roster'))
        rosterWrites.push(request.url());
    });
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog).toHaveAccessibleName('Lineup and rotation');
    await expect(slots.first()).toHaveValue(secondId);
    expect(rosterWrites).toEqual([]);
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(rosterWrites).toHaveLength(1);
  } finally {
    await world.close();
  }
});

test('team setup adds generated and existing unsigned people through one dialog', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/teams/north-1`);
    await page.getByRole('button', { name: 'Edit Lineup and rotation' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Create player', exact: true }).click();
    await dialog.getByLabel('First name', { exact: true }).fill('Created');
    await dialog.getByLabel('Surname', { exact: true }).fill('Reserve');
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(
      dialog.getByRole('button', { name: 'Select unsigned player', exact: true }),
    ).toBeDisabled();
    await dialog.getByRole('button', { name: 'Create player', exact: true }).click();
    await expect(dialog.getByLabel('First name', { exact: true })).toHaveValue('Created');
    await dialog.getByRole('button', { name: 'Add player', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Created Reserve', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Edit Lineup and rotation' }).click();
    await dialog.getByRole('button', { name: 'Select unsigned player', exact: true }).click();
    await dialog
      .getByRole('combobox', { name: 'Players', exact: true })
      .selectOption(world.unsigned.id);
    await dialog.getByRole('button', { name: 'Add player', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Unsigned Reserve', exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Edit Club identity' }).click();
    const bounds = await dialog.boundingBox();
    expect(bounds!.width).toBeGreaterThan(360);
    expect(bounds!.height).toBeGreaterThan(800);
    const actions = dialog.getByRole('button', { name: 'Save changes', exact: true });
    await expect(actions).toBeInViewport();
    await page.screenshot({ path: '/private/tmp/baseball-editor-narrow.png' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Edit Club identity' })).toBeFocused();
  } finally {
    await world.close();
  }
});

test('Live badge stays vertically centered with its season line', async ({ page }) => {
  await page.route('**/api/leagues', async (route) => {
    const response = await route.fetch();
    const leagues = await response.json();
    leagues[0].season.progress = { ...leagues[0].season.progress, state: 'live' };
    await route.fulfill({ json: leagues });
  });
  await page.goto('/leagues');
  const live = page.locator('.league-directory-card .league-status[data-state="live"]').first();
  await expect(live).toBeVisible();
  const centers = await live.evaluate((node) => {
    const badge = node.getBoundingClientRect();
    const line = node.parentElement!.getBoundingClientRect();
    return { badge: badge.y + badge.height / 2, line: line.y + line.height / 2 };
  });
  expect(Math.abs(centers.badge - centers.line)).toBeLessThan(3);
});
