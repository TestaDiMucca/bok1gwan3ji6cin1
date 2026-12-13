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
import { associatePlayer } from '#server/players/memberships';

async function fixture(page: Page) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-creation-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short', mode: 'real-time', openingDate: '2099-01-01' });
  db.exec("UPDATE world_cities SET host_override='topLevel'");
  const password = 'creation browser test password';
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
  ).run(await hashPassword(password));
  const unsigned = draftPlayer(db, { role: 'batter', firstName: 'Chosen', lastName: 'Reserve' });
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  await page.goto(`${url}/manage/leagues`);
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
  return {
    db,
    url,
    unsigned,
    async close() {
      await page.close();
      await app.close();
      db.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
const counts = (db: ReturnType<typeof openLeagueDatabase>) =>
  Object.fromEntries(
    ['leagues', 'teams', 'players', 'player_memberships', 'seasons'].map((table) => [
      table,
      db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n,
    ]),
  );

test('groups league locales and preserves specific locales in saved drafts', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const locale = dialog.getByRole('combobox', { name: 'Locale', exact: true });
    await expect(locale.locator('option')).toHaveCount(15);
    await locale.selectOption({ label: 'Spanish' });
    await dialog.getByRole('button', { name: 'Generate setup preview', exact: true }).click();
    await expect(locale).toHaveValue('es');
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    const saved = world.db.prepare('SELECT id,configuration FROM league_creation_drafts').get()!;
    const config = JSON.parse(String(saved.configuration));
    expect(config.locale).toBe('es');
    world.db
      .prepare('UPDATE league_creation_drafts SET configuration=? WHERE id=?')
      .run(JSON.stringify({ ...config, locale: 'es-VE' }), saved.id!);
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(locale).toHaveValue('es');
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    expect(
      JSON.parse(
        String(
          world.db.prepare('SELECT configuration FROM league_creation_drafts').get()!.configuration,
        ),
      ).locale,
    ).toBe('es-VE');
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await locale.selectOption({ label: 'Cantonese' });
    page.once('dialog', (confirmation) => void confirmation.accept());
    await dialog.getByRole('button', { name: 'Generate setup preview', exact: true }).click();
    await expect(locale).toHaveValue('yue');
  } finally {
    await world.close();
  }
});

test('saves and resumes one setup across wizard/direct presentation, preserves nested edits and completes without publication', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    const before = counts(world.db);
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Resumable League');
    await dialog.getByRole('button', { name: 'Generate setup preview', exact: true }).click();
    await expect(
      dialog.getByRole('region', { name: 'Teams and cities', exact: true }).locator('li'),
    ).toHaveCount(10);
    expect(counts(world.db)).toEqual(before);
    const teams = dialog.getByRole('region', { name: 'Teams and cities', exact: true });
    await teams.locator('li').first().getByRole('button', { name: 'Edit Club setup' }).click();
    await dialog
      .locator('.editor-screen:not([hidden])')
      .getByLabel('Motto', { exact: true })
      .fill('Still staged');
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await dialog.getByRole('combobox', { name: 'Setup view', exact: true }).selectOption('wizard');
    await dialog.getByRole('button', { name: '3. Teams and cities', exact: true }).click();
    await teams.locator('li').first().getByRole('button', { name: 'Edit Club setup' }).click();
    await expect(
      dialog.locator('.editor-screen:not([hidden])').getByLabel('Motto', { exact: true }),
    ).toHaveValue('Still staged');
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await dialog.getByRole('combobox', { name: 'Setup view', exact: true }).selectOption('direct');
    await dialog
      .getByRole('region', { name: 'Teams and cities', exact: true })
      .getByRole('button', { name: 'Edit staff' })
      .first()
      .click();
    await expect(dialog.getByRole('combobox', { name: 'Manager', exact: true })).toHaveValue('');
    await expect(
      dialog.getByRole('combobox', { name: 'Manager', exact: true }).locator('option').first(),
    ).toHaveText('Generate a manager on completion');
    await dialog
      .getByRole('listitem')
      .first()
      .getByRole('button', { name: /^Edit / })
      .click();
    await dialog
      .locator('.editor-screen:not([hidden])')
      .getByLabel('First name', { exact: true })
      .fill('Staged');
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const saved = world.db.prepare('SELECT * FROM league_creation_drafts').get()!;
    const original = JSON.parse(String(saved.configuration));
    expect(original.teams[0].motto).toBe('Still staged');
    expect(original.teams[0].players[0].profile.firstName).toBe('Staged');
    expect(counts(world.db)).toEqual(before);
    await page.reload();
    const savedDraft = page
      .locator('.editor-summary')
      .filter({ has: page.getByRole('heading', { name: 'Resumable League', exact: true }) });
    await expect(savedDraft.getByText('Sun', { exact: true })).toBeVisible();
    await expect(savedDraft.getByText('10 teams', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(dialog.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
      'Resumable League',
    );
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    expect(
      JSON.parse(
        String(
          world.db.prepare('SELECT configuration FROM league_creation_drafts').get()!.configuration,
        ),
      ),
    ).toEqual(original);
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await dialog.getByRole('button', { name: 'Complete setup', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/manage\/leagues\/[a-f0-9-]+$/);
    await expect(
      page.getByRole('heading', { name: 'Resumable League', exact: true }),
    ).toBeVisible();
    const leagueId = new URL(page.url()).pathname.split('/').at(-1)!;
    expect(
      world.db.prepare('SELECT count(*) AS n FROM seasons WHERE league_id=?').get(leagueId)?.n,
    ).toBe(0);
    await page.getByRole('button', { name: 'Preview calendar', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Publish season', exact: true })).toBeEnabled();
    await page.goto(`${world.url}/manage/leagues`);
    const draftLeague = page
      .locator('.management-list > li')
      .filter({ has: page.getByRole('link', { name: 'Resumable League', exact: true }) });
    const draftBadge = draftLeague.locator('.league-draft-badge');
    await expect(draftBadge).toHaveText('Draft');
    await expect(draftBadge).toHaveCSS('border-radius', '999px');
    await expect(draftLeague).toContainText(/Resumable League\s+Draft/);
  } finally {
    await world.close();
  }
});

test('keeps staged players and the draft after a signing race, then permits retry with a replacement choice', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Claim Test');
    await dialog.getByRole('button', { name: 'Generate setup preview', exact: true }).click();
    const rosters = dialog.getByRole('region', { name: 'Teams and cities', exact: true });
    await rosters.getByRole('button', { name: 'Edit staff' }).first().click();
    await dialog.getByRole('button', { name: 'Select unsigned player', exact: true }).click();
    await dialog
      .getByRole('combobox', { name: 'Players', exact: true })
      .selectOption(world.unsigned.id);
    await dialog.getByRole('button', { name: 'Use this player', exact: true }).click();
    await expect(dialog.getByText('Chosen Reserve', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    associatePlayer(world.db, world.unsigned.id, 'north-1', 14);
    const before = counts(world.db);
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await dialog.getByRole('button', { name: 'Complete setup', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Unsigned player');
    expect(counts(world.db)).toEqual(before);
    expect(
      world.db
        .prepare(
          'SELECT count(*) AS n FROM league_creation_drafts WHERE completed_league_id IS NULL',
        )
        .get()?.n,
    ).toBe(1);
    await expect(dialog.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
      'Claim Test',
    );
    await dialog
      .getByRole('region', { name: 'Teams and cities', exact: true })
      .getByRole('button', { name: 'Edit staff' })
      .first()
      .click();
    page.once('dialog', (prompt) => prompt.accept());
    await dialog.getByRole('button', { name: 'Regenerate roster', exact: true }).click();
    await expect(dialog.getByText('Chosen Reserve', { exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await dialog.getByRole('button', { name: 'Complete setup', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Claim Test', exact: true })).toBeVisible();
  } finally {
    await world.close();
  }
});

test('cancels a narrow-screen preview without records and explicitly deletes incomplete saved setups', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const world = await fixture(page);
  try {
    const before = counts(world.db);
    const trigger = page.getByRole('button', { name: 'Create league', exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Generate setup preview', exact: true }).click();
    await expect(
      dialog.getByRole('region', { name: 'Teams and cities', exact: true }).locator('li'),
    ).toHaveCount(10);
    expect(await dialog.evaluate((node) => node.scrollWidth <= window.innerWidth)).toBe(true);
    page.once('dialog', (prompt) => prompt.accept());
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(counts(world.db)).toEqual(before);
    expect(world.db.prepare('SELECT count(*) AS n FROM league_creation_drafts').get()?.n).toBe(0);
    await page.keyboard.press('Enter');
    await dialog.getByRole('combobox', { name: 'Setup view', exact: true }).selectOption('wizard');
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    page.once('dialog', (prompt) => prompt.accept());
    await page.getByRole('button', { name: 'Delete draft', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toHaveCount(0);
    expect(counts(world.db)).toEqual(before);
    expect(world.db.prepare('SELECT count(*) AS n FROM league_creation_drafts').get()?.n).toBe(0);
  } finally {
    await world.close();
  }
});

test('shows each setup team’s current city and division', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Generate setup preview', exact: true }).click();
    const row = dialog.getByRole('region', { name: 'Teams and cities' }).locator('li').first();
    await row.getByRole('button', { name: 'Edit Club setup' }).click();
    const editor = dialog.locator('.editor-screen:not([hidden])');
    const city = editor.getByLabel('City', { exact: true });
    const division = editor.getByRole('combobox', { name: 'Division', exact: true });
    const cityName = await city.evaluate(
      (node: HTMLSelectElement) => node.selectedOptions[0]?.text,
    );
    const divisionName = await division.evaluate(
      (node: HTMLSelectElement) => node.selectedOptions[0]?.text,
    );
    const abbreviation = await editor.getByLabel('Abbreviation', { exact: true }).inputValue();
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(row.locator('.creation-team-identity > .management-subtext')).toHaveText(
      `${cityName} · ${divisionName}`,
    );
    await expect(row.locator('.creation-team-identity > span').first()).toContainText(
      `(${abbreviation})`,
    );
    await row.getByRole('button', { name: 'Edit Club setup' }).click();
    const cityOptions = await city
      .locator('option:not([disabled])')
      .evaluateAll((options: HTMLOptionElement[]) =>
        options.map(({ value, text }) => ({ value, text })),
      );
    const currentCity = await city.inputValue();
    const nextCity = cityOptions.find(({ value }) => value !== currentCity)!;
    const divisionOptions = await division
      .locator('option')
      .evaluateAll((options: HTMLOptionElement[]) =>
        options.map(({ value, text }) => ({ value, text })),
      );
    const currentDivision = await division.inputValue();
    const nextDivision = divisionOptions.find(({ value }) => value !== currentDivision)!;
    await city.selectOption(nextCity.value);
    await division.selectOption(nextDivision.value);
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(row.locator('.creation-team-identity > .management-subtext')).toHaveText(
      `${nextCity.text} · ${nextDivision.text}`,
    );
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(row.locator('.creation-team-identity > .management-subtext')).toBeVisible();
    }
  } finally {
    await world.close();
  }
});

test('monthly setup does not ask for a season month', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Monthly League');
    await dialog.getByRole('combobox', { name: 'Scheduling mode' }).selectOption('monthly');
    await expect(dialog.getByLabel('Season month')).toHaveCount(0);
    await expect(dialog.getByLabel('Opening date')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Generate setup preview' }).click();
    await expect(
      dialog.getByRole('region', { name: 'Teams and cities' }).locator('li'),
    ).toHaveCount(10);
    await dialog.getByRole('button', { name: 'Complete setup' }).click();
    await expect(dialog).not.toBeVisible();
    await page.getByRole('button', { name: 'Preview calendar' }).click();
    await expect(page.getByRole('button', { name: 'Publish season' })).toBeEnabled();
  } finally {
    await world.close();
  }
});

test('letter logos follow a team name in the creation editor', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Default letter logos').check();
    await dialog.getByRole('button', { name: 'Generate setup preview', exact: true }).click();
    const teams = dialog.getByRole('region', { name: 'Teams and cities', exact: true });
    await teams.locator('li').first().getByRole('button', { name: 'Edit Club setup' }).click();
    const editor = dialog.locator('.editor-screen:not([hidden])');
    await editor.getByLabel('Name', { exact: true }).fill('Albatrosses');
    await editor.getByText('Artwork', { exact: true }).click();
    const mark = editor.locator('.portrait-editor-logo svg path');
    await expect(mark).toHaveCount(1);
    const first = await mark.getAttribute('d');
    await editor.getByLabel('Name', { exact: true }).fill('Zebras');
    await expect.poll(() => mark.getAttribute('d')).not.toBe(first);
  } finally {
    await world.close();
  }
});

test('creates the Isles setup with four teams in one division', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: 'Template' }).selectOption('isles');
    await dialog.getByRole('button', { name: 'Generate setup preview', exact: true }).click();
    await expect(
      dialog.getByRole('region', { name: 'Teams and cities' }).locator('li'),
    ).toHaveCount(4);
    const divisionRows = dialog
      .getByRole('region', { name: 'Format and divisions' })
      .locator('.editor-row');
    await expect(divisionRows).toHaveCount(1);
    await expect(divisionRows.first()).toContainText('Isles');
  } finally {
    await world.close();
  }
});
