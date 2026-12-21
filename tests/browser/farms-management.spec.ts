import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { hashPassword } from '#server/application/management/passwords';

async function startFarmWorld() {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-farms-browser-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 105, preset: 'short' });
  initializeLeague(db, { seed: 106, preset: 'short', league: 'coastal' });
  db.prepare("UPDATE leagues SET classification='earth' WHERE id='coastal'").run();
  db.exec(
    "UPDATE club_farm_links SET active=0 WHERE kind='automatic' AND parent_team_id IN (SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id WHERE d.league_id='coastal')",
  );
  db.prepare('UPDATE stats_progress SET ready=1 WHERE singleton=1').run();
  db.exec(`
    INSERT OR IGNORE INTO manager_stats_receipts SELECT game_id FROM league_game_results;
    INSERT OR IGNORE INTO stats_situational_receipts SELECT game_id FROM league_game_results;
    INSERT OR IGNORE INTO stats_pitching_milestone_receipts SELECT game_id FROM league_game_results;
  `);
  const password = 'farm management browser password';
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('farm-admin','farm-admin',?,'admin',0)",
  ).run(await hashPassword(password));
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
    maintenanceMode: true,
  });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  return {
    app,
    url,
    password,
    close: async () => {
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test('farm schedule settings are private and saved through the management screen', async ({
  page,
}) => {
  const world = await startFarmWorld();
  try {
    await page.goto(`${world.url}/manage/farms`);
    await expect(page).toHaveURL(`${world.url}/sign-in`);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

    await page.getByLabel('Username').fill('farm-admin');
    await page.getByLabel('Password', { exact: true }).fill(world.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(`${world.url}/manage/farms`);
    const farmLink = page
      .getByRole('navigation', { name: 'Manage' })
      .getByRole('link', { name: 'Farm systems' });
    await farmLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${world.url}/manage/farms`);
    await expect(page.getByRole('heading', { name: 'Farm systems' })).toBeVisible();
    const affiliation = page;
    await affiliation
      .getByRole('combobox', { name: 'Parent club', exact: true })
      .selectOption('north-1');
    await affiliation
      .getByRole('combobox', { name: 'Farm club', exact: true })
      .selectOption('coastal-harbor-1');
    await affiliation.getByRole('button', { name: 'Preview affiliation' }).click();
    await expect(
      affiliation.getByRole('heading', { name: 'Retained paid farm reserves' }),
    ).toBeVisible();
    const response = page.waitForResponse(
      (r) => r.url().endsWith('/api/manage/farms/affiliation') && r.request().method() === 'POST',
    );
    await affiliation.getByRole('button', { name: 'Confirm affiliation' }).click();
    const committed = await response;
    expect(committed.status(), await committed.text()).toBe(200);
    await expect
      .poll(async () =>
        (await page.request.get(`${world.url}/api/manage/teams/north-1/farms`)).json(),
      )
      .toMatchObject({
        links: expect.arrayContaining([
          expect.objectContaining({ kind: 'explicit', active: true }),
        ]),
      });
    await page.getByLabel('Daily game time').fill('20:30');
    await page.getByRole('button', { name: 'Save schedule' }).click();
    await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
    await expect
      .poll(async () => (await page.request.get(`${world.url}/api/manage/farms`)).json())
      .toMatchObject({
        settings: { dailyTime: '20:30', enabled: true },
      });
  } finally {
    await page.close();
    await world.close();
  }
});

test('team farm details require an authorized management session', async ({ request }) => {
  const world = await startFarmWorld();
  try {
    const result = await request.get(`${world.url}/api/manage/teams/north-1/farms`);
    expect(result.status()).toBe(401);
  } finally {
    await world.close();
  }
});
