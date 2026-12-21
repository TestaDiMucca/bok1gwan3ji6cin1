import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { defaultArtwork } from '#server/application/management/portraits';
import { generatedManagerTraits } from '#server/baseball/league/managers/strategy/traits';

test('admin opens a manager editor, saves identity and personalities, and sees them on the public profile', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-manager-editor-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const unassignedId = 'unassigned-manager-fixture';
  db.prepare('INSERT INTO managers(id,name,portrait,age_lines,traits) VALUES(?,?,?,?,?)').run(
    unassignedId,
    'Unassigned Manager',
    JSON.stringify(defaultArtwork(unassignedId, 'en-US').recipe),
    1,
    JSON.stringify(generatedManagerTraits(unassignedId)),
  );
  db.exec("UPDATE managers SET portrait=json_set(portrait,'$.cap','1','$.accessory','1')");
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/managers`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('manager editor test password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.locator('.management-list a').first().click();
    await expect(page).toHaveURL(/\/manage\/managers\//);
    const id = page.url().split('/').at(-1)!;
    await page.getByRole('button', { name: 'Edit Manager', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('img', { name: 'Manager portrait' })).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill('Test Manager');
    const evaluation = page.getByLabel('Evaluation', { exact: true });
    await evaluation.focus();
    await evaluation.fill('5');
    await page.keyboard.press('Tab');
    await expect(evaluation).toHaveValue('5');
    await page.getByLabel('Leadership', { exact: true }).fill('10');
    const layers = page.getByRole('group', { name: 'Portrait layers', exact: true });
    const age = layers.getByLabel('Age overlay', { exact: true });
    await expect(age.locator('option')).toHaveText([
      'None',
      'Subtle lines',
      'Defined lines',
      'Under-eye lines',
      'Cheek folds',
      'Forehead wrinkles',
    ]);
    await age.selectOption('3');
    await page.getByRole('combobox', { name: 'Portrait pool', exact: true }).selectOption('m');
    await layers.getByRole('combobox', { name: 'Hairstyle', exact: true }).selectOption('receding');
    await expect(
      page
        .getByRole('img', { name: 'Manager portrait' })
        .locator('[data-asset="non-player/m/hair/receding.front.svg"]'),
    ).toBeVisible();
    await page.getByRole('combobox', { name: 'Portrait pool', exact: true }).selectOption('f');
    await layers
      .getByRole('combobox', { name: 'Hairstyle', exact: true })
      .selectOption('double-bob');
    await expect(
      page
        .getByRole('img', { name: 'Manager portrait' })
        .locator('[data-asset="non-player/f/hair/double-bob.front.svg"]'),
    ).toBeVisible();
    const order = await page
      .getByRole('img', { name: 'Manager portrait' })
      .evaluate((svg) =>
        [...svg.querySelectorAll('[data-asset],[data-portrait-age]')].map(
          (element) => element.getAttribute('data-asset') ?? 'age-overlay',
        ),
      );
    const overlay = order.indexOf('age-overlay');
    expect(overlay).toBe(order.findIndex((asset) => asset.startsWith('faces/')) + 1);
    for (const prefix of ['eyes/', 'noses/', 'mouths/', 'facial-hair/', 'accessories/', 'caps/']) {
      const feature = order.findIndex((asset) => asset.startsWith(prefix));
      if (feature >= 0) expect(feature).toBeGreaterThan(overlay);
    }
    expect(
      order.findIndex((asset) => asset.includes('hair/') && asset.endsWith('.front.svg')),
    ).toBeGreaterThan(overlay);
    await page.getByRole('button', { name: 'Quirks', exact: true }).focus();
    await page.keyboard.press('Enter');
    const passive = page.getByRole('menuitemcheckbox', { name: 'Passive', exact: true });
    const checked = (await passive.getAttribute('aria-checked')) === 'true';
    await passive.click();
    await page.keyboard.press('Escape');
    const response = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && response.url().includes('/managers/'),
    );
    await page.getByRole('button', { name: 'Save changes' }).click();
    expect((await response).ok()).toBe(true);
    await expect(page.getByRole('heading', { name: 'Test Manager', exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Edit Manager', exact: true }).click();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Test Manager');
    await expect(page.getByLabel('Age overlay', { exact: true })).toHaveValue('3');
    await expect(page.getByRole('combobox', { name: 'Hairstyle', exact: true })).toHaveValue(
      'double-bob',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.screenshot({
      path: join(tmpdir(), 'manager-age-layers-narrow.png'),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: join(tmpdir(), 'manager-age-layers-wide.png'), fullPage: true });
    await page.goto(`${url}/managers/${id}`);
    await expect(page.locator('[data-portrait-age="3"]')).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Test Manager', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Manager traits' })).toBeVisible();
    await expect(page.locator('.scouting-chart')).toHaveAttribute(
      'aria-label',
      'Manager traits on a scale from 1 to 10',
    );
    await expect(page.getByRole('row', { name: 'Evaluation 5' })).toBeVisible();
    await expect(page.getByRole('row', { name: 'Leadership 10' })).toBeVisible();
    await expect(page.locator('.scouting-scores tbody th')).toHaveText([
      'Evaluation',
      'Tactics',
      'Staff Management',
      'Adaptability',
      'Leadership',
    ]);
    await expect(page.locator('.scouting-scores')).toContainText('Staff Management');
    await expect(page.locator('.quirk-badges')).toContainText(checked ? '' : 'Passive');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${url}/managers/${unassignedId}`);
    await expect(page.getByText('This manager has no published assignments.')).toBeVisible();
    await expect(page.locator('.scouting-chart')).toBeVisible();
    await page.goto(`${url}/manage/world`);
    const warmup = page.getByLabel('Pregame warmup (s)');
    await expect(warmup).toHaveValue('10');
    await expect(warmup).toHaveAttribute('min', '5');
    await expect(warmup).toHaveAttribute('max', '60');
    await warmup.fill('60');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('status').last()).toContainText('Saved');
    await page.reload();
    await expect(page.getByLabel('Pregame warmup (s)')).toHaveValue('60');
  } finally {
    await page.close();
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
