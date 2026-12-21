import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { expect, test } from '@playwright/test';

test('player quirks can be explained, selected and saved', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-player-quirks-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/players`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('player quirks browser password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.locator('.management-list a').first().click();
    const detailsEdit = page.getByRole('button', { name: 'Edit Player details' });
    await detailsEdit.click();
    const details = page.getByRole('dialog', { name: 'Player details' });
    const identity = details.getByRole('button', { name: 'Identity', exact: true });
    await identity.focus();
    await identity.press('ArrowDown');
    await expect(details.getByRole('button', { name: 'Artwork', exact: true })).toBeFocused();
    await details.getByRole('button', { name: 'Close editor' }).click();
    await expect(detailsEdit).toBeFocused();

    const skillsEdit = page.getByRole('button', { name: 'Edit Skills and traits' });
    await skillsEdit.click();
    const skills = page.getByRole('dialog', { name: 'Skills and traits' });
    const options = skills.getByRole('button', { name: 'Options', exact: true });
    await options.press('Enter');
    await expect(options).toHaveAttribute('aria-expanded', 'true');
    const quirks = skills.getByRole('group', { name: 'Quirks' });
    await quirks.getByRole('button', { name: 'Quirks' }).press('Enter');
    const homesick = page.getByRole('menuitemcheckbox', { name: 'Homesick' });
    await expect(homesick).toBeFocused();
    await expect(page.getByRole('tooltip')).toContainText('Gets a hot-streak boost');
    const wasChecked = (await homesick.getAttribute('aria-checked')) === 'true';
    await homesick.press('Enter');
    await expect(homesick).toHaveAttribute('aria-checked', String(!wasChecked));
    await page.keyboard.press('Escape');
    const saved = page.waitForResponse(
      (response) => response.request().method() === 'PUT' && response.url().includes('/players/'),
    );
    await skills.getByRole('button', { name: 'Save changes' }).click();
    expect((await saved).ok()).toBe(true);
    await expect(skills).toHaveCount(0);
    await page.reload();
    await skillsEdit.click();
    await options.click();
    await quirks.getByRole('button', { name: 'Quirks' }).click();
    await expect(homesick).toHaveAttribute('aria-checked', String(!wasChecked));
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('re-roll updates a roster player in place and refreshes the editor', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-player-reroll-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 2000, preset: 'short' });
  const id = 'north-1-b1';
  db.prepare(
    "UPDATE players SET player=json_set(player,'$.firstName','Rerollsentinel','$.name','Rerollsentinel Player') WHERE id=?",
  ).run(id);
  const before = db.prepare('SELECT * FROM player_memberships WHERE player_id=?').all(id);
  const position = db
    .prepare("SELECT player ->> '$.position' AS position FROM players WHERE id=?")
    .get(id)?.position;
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/teams/north-1/players/${id}`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('player reroll browser password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    const edit = page.getByRole('button', { name: 'Edit Player details' });
    const details = page.getByRole('dialog', { name: 'Player details' });
    const firstName = details.getByRole('textbox', { name: 'First name', exact: true });
    await edit.click();
    await expect(firstName).toHaveValue('Rerollsentinel');
    await details.getByRole('button', { name: 'Close editor' }).click();

    const general = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'General', exact: true }),
    });
    const reroll = general.getByRole('button', { name: 'Re-roll player', exact: true });
    await expect(reroll).toBeVisible();
    page.once('dialog', (dialog) => void dialog.accept());
    const reply = page.waitForResponse(
      (response) => response.request().method() === 'POST' && response.url().endsWith('/reroll'),
    );
    await reroll.click();
    expect((await reply).ok()).toBe(true);
    await edit.click();
    await expect(firstName).not.toHaveValue('Rerollsentinel');
    await expect(page).toHaveURL(`${url}/manage/teams/north-1/players/${id}`);
    expect(db.prepare('SELECT * FROM player_memberships WHERE player_id=?').all(id)).toEqual(
      before,
    );
    expect(
      db.prepare("SELECT player ->> '$.position' AS position FROM players WHERE id=?").get(id)
        ?.position,
    ).toBe(position);
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
