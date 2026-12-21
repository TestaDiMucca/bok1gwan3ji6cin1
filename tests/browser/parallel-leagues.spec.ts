import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { hashPassword } from '#server/application/management/passwords';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('admins manage governance and spectators filter records by ecosystem', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-parallel-ui-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 25, preset: 'short', mode: 'real-time', openingDate: '2099-01-01' });
  const password = 'parallel league test password';
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
  ).run(await hashPassword(password));
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/leagues/continental`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const governance = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'League governance' }) })
      .last();
    await expect(governance).toBeVisible();
    await governance.getByLabel('Allow autonomy').check();
    await governance.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(governance.getByLabel('Allow autonomy')).toBeChecked();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${url}/stats?view=records`);
    const ecosystem = page.getByRole('combobox', { name: 'Ecosystem' });
    await ecosystem.press('ArrowDown');
    await ecosystem.selectOption('women');
    await expect(page).toHaveURL(/recordEcosystem=women/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('edits and creates presidents through the shared editor dialogs', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-president-ui-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 25, preset: 'short', mode: 'real-time', openingDate: '2099-01-01' });
  const password = 'president test password';
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
  ).run(await hashPassword(password));
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/leagues/continental`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'League governance' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create', exact: true })).toHaveCount(0);
    await page.goto(`${url}/manage/characters/presidents`);
    await expect(page.getByRole('navigation', { name: 'Characters' })).toBeVisible();
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name', { exact: true }).fill('New President');
    await expect(dialog.getByLabel('Approach')).toBeVisible();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit New President' }).click();
    await dialog.getByLabel('Name', { exact: true }).fill('Updated President');
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Edit Updated President' })).toBeVisible();
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
