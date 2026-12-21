import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { hashPassword } from '#server/application/management/passwords';

test('edits class and mottos through normal forms and shows accessible icons at narrow and wide widths', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-classification-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short', mode: 'real-time', openingDate: '2099-01-01' });
  db.exec("UPDATE world_cities SET host_override='topLevel'");
  const password = 'classification test password';
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
  ).run(await hashPassword(password));
  const teamId = String(db.prepare('SELECT id FROM teams ORDER BY id LIMIT 1').get()!.id);
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  try {
    await page.goto(`${url}/manage`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
    await page.goto(`${url}/manage/leagues/continental`);
    await page.getByRole('button', { name: 'Edit League identity' }).click();
    const identity = page.getByRole('dialog', { name: 'League identity', exact: true });
    await identity
      .getByRole('combobox', { name: 'Classification', exact: true })
      .selectOption('earth');
    await identity.getByLabel('Motto', { exact: true }).fill('Ready together');
    await identity.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(identity).toHaveCount(0);
    const leagueMotto = page.locator('.entity-motto').filter({ hasText: 'Ready together' });
    await expect(leagueMotto).toBeVisible();
    await expect(leagueMotto).toHaveCSS('color', 'rgb(74, 98, 84)');
    await page.goto(`${url}/manage/teams/${teamId}`);
    await page.getByRole('button', { name: 'Edit Club identity' }).click();
    const club = page.getByRole('dialog', { name: 'Club identity', exact: true });
    await club.getByLabel('Motto', { exact: true }).fill('Play every out');
    await club.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(club).toHaveCount(0);
    const teamMotto = page.locator('.entity-motto').filter({ hasText: 'Play every out' });
    await expect(teamMotto).toBeVisible();
    await expect(teamMotto).toHaveCSS('color', 'rgb(74, 98, 84)');
    await page.goto(`${url}/leagues/continental`);
    await expect(page.locator('.entity-motto').filter({ hasText: 'Ready together' })).toHaveCSS(
      'color',
      'rgb(74, 98, 84)',
    );
    await page.goto(`${url}/leagues/continental/teams/${teamId}`);
    await expect(page.locator('.entity-motto').filter({ hasText: 'Play every out' })).toHaveCSS(
      'color',
      'rgb(74, 98, 84)',
    );
    const badge = page.locator('.league-class-badge').first();
    await expect(badge).toHaveText('Earth');
    await expect(badge.locator('svg')).toHaveAttribute('aria-hidden', 'true');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(badge).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.goto(`${url}/leagues`);
    await expect(page.locator('.league-class-badge').first()).toHaveText('Earth');
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
