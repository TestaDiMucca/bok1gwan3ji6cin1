import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { openLeagueDatabase } from '#server/storage/database';
import { initializeLeague } from '#server/league/repository';
import { hashPassword } from '#server/management/passwords';

async function fixture(page: Page) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-ui-consistency-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short', mode: 'real-time', openingDate: '2099-01-01' });
  const password = 'consistent management password';
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
  ).run(await hashPassword(password));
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
    db,
    url,
    async close() {
      await page.close();
      await app.close();
      db.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
test('manager creation exposes portrait and personality options in one modal and commits them together', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    const count = world.db.prepare('SELECT count(*) AS n FROM managers').get()?.n;
    await page.goto(`${world.url}/leagues`);
    const card = page.locator('.league-directory-card').first();
    const badge = card.locator('.league-class-badge');
    await expect(badge).toBeVisible();
    const cardBox = (await card.boundingBox())!,
      badgeBox = (await badge.boundingBox())!;
    expect(badgeBox.x + badgeBox.width).toBeGreaterThan(cardBox.x + cardBox.width - 30);
    expect(badgeBox.y).toBeLessThan(cardBox.y + 30);
    await page.goto(`${world.url}/leagues/continental`);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb', exact: true })).toContainText(
      'Leagues',
    );
    await expect(page.getByRole('navigation', { name: 'Breadcrumb', exact: true })).toContainText(
      'Continental Baseball League',
    );
    await page.screenshot({ path: join(tmpdir(), 'league-consistency-wide.png'), fullPage: true });
    await page.goto(`${world.url}/manage/managers`);
    await page.getByRole('button', { name: 'Create manager', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name', { exact: true }).fill('Created Together');
    await dialog.getByLabel('Age overlay', { exact: true }).selectOption('3');
    await dialog.getByRole('button', { name: 'Quirks', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Passive', exact: true }).click();
    await page.keyboard.press('Escape');
    await dialog.getByLabel('Passive strength', { exact: true }).fill('0.65');
    await dialog.getByRole('button', { name: 'Create manager', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const saved = world.db.prepare("SELECT * FROM managers WHERE name='Created Together'").get()!;
    expect(saved.age_lines).toBe(3);
    expect(JSON.parse(String(saved.quirks))).toEqual([{ key: 'passive', strength: 0.65 }]);
    expect(world.db.prepare('SELECT count(*) AS n FROM managers').get()?.n).toBe(Number(count) + 1);
    await page.getByRole('button', { name: 'Create manager', exact: true }).click();
    await dialog.getByLabel('Name', { exact: true }).fill('Discard this manager');
    page.once('dialog', (prompt) => prompt.accept());
    await page.keyboard.press('Escape');
    expect(
      world.db.prepare("SELECT 1 FROM managers WHERE name='Discard this manager'").get(),
    ).toBeUndefined();
    await page.goto(`${world.url}/manage/players`);
    await expect(page.getByRole('heading', { name: 'Draft players', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Draft player', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Draft bulk', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Draft single player', exact: true }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('First name', { exact: true }).fill('Modal');
    await dialog.getByLabel('Surname', { exact: true }).fill('Player');
    await dialog.getByRole('button', { name: 'Draft player', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole('status').getByRole('link', { name: 'Modal Player', exact: true }),
    ).toBeVisible();
  } finally {
    await world.close();
  }
});
test('world creation verifies its map in a child screen, retains values on Back, and moves world controls to the world page', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await expect(page.getByRole('button', { name: 'Pause world', exact: true })).toHaveCount(0);
    await page.goto(`${world.url}/admin`);
    await expect(page.getByRole('button', { name: 'Pause world', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Create world', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('World name').fill('Modal Map World');
    await dialog.getByLabel('Generation seed').fill('14');
    await dialog.getByLabel('World map SVG (optional)').setInputFiles({
      name: 'map.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g id="land"><polygon points="10,10 950,10 950,470 10,470"/></g></svg>',
      ),
    });
    await dialog.getByRole('button', { name: 'Create world', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(dialog.getByRole('img', { name: 'Confirm world map', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(dialog.getByLabel('World name')).toHaveValue('Modal Map World');
    await expect(dialog.getByLabel('Generation seed')).toHaveValue('14');
    await page.setViewportSize({ width: 390, height: 844 });
    await dialog.getByRole('button', { name: 'Create world', exact: true }).click();
    await expect(dialog.getByRole('img', { name: 'Confirm world map', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Create world', exact: true }).click();
    await expect(page).toHaveURL(/\/worlds\/[a-f0-9-]+\/manage\/world$/);
    await expect(page.getByRole('button', { name: 'Pause world', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'World editors', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await world.close();
  }
});

test('normal league management exposes playback overrides with baseline inheritance', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/leagues/continental`);
    const edit = page.getByRole('button', { name: 'Edit League playback overrides', exact: true });
    await edit.click();
    const dialog = page.getByRole('dialog');
    await expect(
      dialog.getByText('Leave a field blank to use the global setting.', { exact: false }),
    ).toHaveCount(0);
    await expect(dialog.locator('.management-fields')).toHaveCSS('align-content', 'start');
    await expect(
      dialog.getByRole('combobox', { name: 'League to configure', exact: true }),
    ).toHaveCount(0);
    const delay = dialog.getByLabel('League pitch delay (s)', { exact: true });
    await delay.fill('8');
    await dialog.getByLabel('Break between rounds (s)', { exact: true }).fill('45');
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(
      world.db
        .prepare(
          "SELECT league_pitch_ms,round_pause_ms FROM league_playback_settings WHERE league_id='continental'",
        )
        .get(),
    ).toMatchObject({ league_pitch_ms: 8000, round_pause_ms: 45000 });
    await edit.click();
    await expect(delay).toHaveValue('8');
    await delay.fill('');
    await dialog.getByLabel('Break between rounds (s)', { exact: true }).fill('');
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(
      world.db
        .prepare(
          "SELECT league_pitch_ms,round_pause_ms FROM league_playback_settings WHERE league_id='continental'",
        )
        .get(),
    ).toMatchObject({ league_pitch_ms: null, round_pause_ms: null });
  } finally {
    await world.close();
  }
});
