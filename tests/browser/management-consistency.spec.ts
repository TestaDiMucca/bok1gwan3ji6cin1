import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { hashPassword } from '#server/application/management/passwords';
import { placeOnInjuredList } from '#server/baseball/league/workload/injured-list';

async function fixture(page: Page, mode: 'real-time' | 'constant' = 'real-time') {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-ui-consistency-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, {
    seed: 81,
    preset: 'short',
    mode,
    openingDate: mode === 'real-time' ? '2099-01-01' : undefined,
  });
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
      await page.context().close();
      await app.close();
      db.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test.describe('local rest hours', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('shows and saves rest hours in the browser timezone', async ({ page }) => {
    const world = await fixture(page);
    try {
      await page.clock.setFixedTime(new Date('2026-01-15T12:00:00Z'));
      await page.goto(`${world.url}/manage/world`);
      await page.getByLabel('Rest starts (local)').fill('22:30');
      await page.getByLabel('Rest ends (local)').fill('06:15');
      await expect(
        page.getByRole('img', { name: 'Rest hours from 22:30 to 06:15 · America/Los_Angeles' }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.locator('.world-save-actions').getByRole('status')).toHaveText('Saved.');
      expect(
        world.db
          .prepare('SELECT rest_start_minute,rest_end_minute FROM playback_settings WHERE id=1')
          .get(),
      ).toMatchObject({ rest_start_minute: 390, rest_end_minute: 855 });
      await page.reload();
      await expect(page.getByLabel('Rest starts (local)')).toHaveValue('22:30');
      await expect(page.getByLabel('Rest ends (local)')).toHaveValue('06:15');
    } finally {
      await world.close();
    }
  });
});
test('manage pages share panel spacing and keep switches and editors aligned', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${world.url}/manage/farms`);
    const main = page.locator('.management-page');
    await expect(main).toHaveCSS('display', 'grid');
    const toggle = page.getByRole('switch', { name: 'Run farm games' });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveCSS('align-items', 'center');
    await expect(toggle).toHaveCSS('border-top-width', '0px');
    await page.goto(`${world.url}/manage/leagues/continental`);
    const summary = page.locator('.editor-summary').first();
    await expect(summary).toHaveCSS('display', 'grid');
    await expect(summary.locator('.editor-summary-heading')).toHaveCSS('align-items', 'center');
    await summary.getByRole('button', { name: 'Edit League identity' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.management-fields')).toHaveCSS('align-content', 'start');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      1440,
    );
  } finally {
    await world.close();
  }
});

test('world management groups cities and puts maintenance before world creation', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/world`);
    const cities = page.getByRole('button', { name: 'Cities', exact: true });
    await expect(cities).toHaveAttribute('aria-expanded', 'false');
    await cities.click();
    await expect(cities).toHaveAttribute('aria-expanded', 'true');
    const editRegion = page.getByRole('button', { name: 'Edit North-west' });
    await expect(editRegion.locator('svg')).toBeVisible();
    await page.goto(`${world.url}/manage/players`);
    await expect(page.getByRole('heading', { name: 'Fill blank player fields' })).toHaveCount(0);
    await page.goto(`${world.url}/admin`);
    const maintenance = page.getByRole('heading', { name: 'Fill blank player fields' });
    await expect(maintenance).toBeVisible();
    const create = page.getByRole('button', { name: 'Create world', exact: true });
    expect((await maintenance.boundingBox())!.y).toBeLessThan((await create.boundingBox())!.y);
  } finally {
    await world.close();
  }
});

test('world settings share one save action across world and global playback settings', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    const session = await (await page.request.get(`${world.url}/api/manage/session`)).json();
    const account = await page.request.post(`${world.url}/api/manage/accounts`, {
      headers: { origin: world.url, 'x-csrf-token': session.csrf },
      data: { username: 'world-editor', role: 'editor', password: 'editor test password' },
    });
    expect(account.status()).toBe(201);
    await page.goto(`${world.url}/manage/world`);
    const settings = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'World settings', exact: true }) });
    const global = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Playback settings', exact: true }) });
    const save = page.getByRole('button', { name: 'Save changes', exact: true });
    await expect(save).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'League playback overrides' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Maintenance', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save editors' })).toHaveCount(0);
    await page.getByRole('button', { name: 'World editors' }).click();
    await expect(page.getByRole('menuitemcheckbox', { name: 'world-editor' })).toHaveAttribute(
      'data-state',
      'checked',
    );
    await page.getByRole('menuitemcheckbox', { name: 'world-editor' }).click();
    await page.keyboard.press('Escape');
    await settings.getByLabel('Name', { exact: true }).fill('Unified World');
    await global.getByLabel('League pitch delay (s)', { exact: true }).fill('41');
    await save.click();
    await expect(page.locator('.world-save-actions').getByRole('status')).toHaveText('Saved.');
    await expect(save).toBeDisabled();
    await page.reload();
    await page.getByRole('button', { name: 'World editors' }).click();
    await expect(page.getByRole('menuitemcheckbox', { name: 'world-editor' })).toHaveAttribute(
      'data-state',
      'unchecked',
    );
    await page.keyboard.press('Escape');
    await expect(settings.getByLabel('Name', { exact: true })).toHaveValue('Unified World');
    await expect(global.getByLabel('League pitch delay (s)', { exact: true })).toHaveValue('41');
    await settings.getByLabel('Name', { exact: true }).fill('Not Saved');
    await global.getByLabel('League pitch delay (s)', { exact: true }).fill('0.5');
    await save.click();
    expect(world.db.prepare('SELECT name FROM world_settings').get()?.name).toBe('Unified World');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await world.close();
  }
});

test('player cards and headings show an injured status icon', async ({ page }) => {
  const world = await fixture(page);
  try {
    placeOnInjuredList(world.db, 'north-1-b1', 3);
    await page.route('**/api/players/north-1-b1', async (route) => {
      const response = await route.fetch();
      const player = await response.json();
      await route.fulfill({
        response,
        json: {
          ...player,
          debut: {
            team: { id: 'north-1', name: 'Debut Team', leagueId: 'continental' },
            season: { number: 1, name: 'First Season', abbreviation: 'FS' },
          },
        },
      });
    });
    await page.goto(`${world.url}/player/north-1-b1`);
    await expect(page.locator('h1').getByRole('img', { name: 'Injured List' })).toBeVisible();
    await expect(
      page.locator('.player-card-status').getByRole('img', { name: 'Injured List' }),
    ).toBeVisible();
    const data = await (await page.request.get(`${world.url}/api/players/north-1-b1/card`)).json();
    expect(data.onInjuredList).toBe(true);
    const bio = page.getByLabel('Player bio');
    await expect(bio.locator('.player-bio-row').first().locator('dt')).toHaveText([
      'Team',
      'League',
      'Sun league debut',
    ]);
    await expect(bio.locator('.player-bio-compact')).toContainText('Debut Team');
  } finally {
    await world.close();
  }
});

test('character creation uses editor dialogs for presidents, coaches and civic figures', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    for (const entry of [
      {
        path: '/manage/characters/presidents',
        action: 'Create president',
        name: 'Test President',
        table: 'league_presidents',
      },
      { path: '/manage/coaches', action: 'Create coach', name: 'Test Coach', table: 'coaches' },
      {
        path: '/manage/characters/civic',
        action: 'Create civic figure',
        name: 'Test Civic',
        table: 'civic_figures',
      },
    ]) {
      await page.goto(`${world.url}${entry.path}`);
      await page.getByRole('button', { name: entry.action, exact: true }).click();
      const dialog = page.getByRole('dialog', { name: entry.action });
      await dialog.getByLabel('Name', { exact: true }).fill(entry.name);
      await dialog.getByRole('button', { name: entry.action, exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(
        world.db.prepare(`SELECT 1 FROM ${entry.table} WHERE name=?`).get(entry.name),
      ).toBeTruthy();
    }
  } finally {
    await world.close();
  }
});

test('civic profile editor uses shared controls and saves changes', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/characters/civic`);
    await page.getByRole('button', { name: 'Create civic figure' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create civic figure' });
    await dialog.getByLabel('Name', { exact: true }).fill('Civic UI Test');
    await dialog.getByRole('button', { name: 'Create civic figure' }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('link', { name: /Civic UI Test/ }).click();
    const bio = page.locator('.player-bio[aria-label="Profile"]');
    await expect(bio).toContainText('Hometown');
    await expect(bio).toHaveCSS('display', 'grid');
    await page.getByRole('button', { name: 'Edit Profile' }).click();
    const edit = page.getByRole('dialog', { name: 'Profile' });
    const starred = edit.getByRole('switch', { name: 'Starred' });
    await starred.click();
    await expect(starred).toHaveAttribute('aria-checked', 'true');
    await edit.getByRole('button', { name: /Interests/ }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.getByRole('menuitemcheckbox').first().click();
    await page.getByRole('menuitemcheckbox').first().focus();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await edit.getByRole('button', { name: 'Artwork' }).click();
    await expect(edit.getByText('Generate outfit colors')).toBeVisible();
    await expect(edit.locator('.portrait-stage')).toBeVisible();
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(edit).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit Profile' }).click();
    await expect(page.getByRole('switch', { name: 'Starred' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  } finally {
    await world.close();
  }
});

test('bulk drafting opens directly and preserves edits after a failed save', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/players`);
    await page.getByRole('spinbutton', { name: 'Number of players' }).fill('2');
    await page.getByRole('combobox', { name: 'Gender' }).selectOption('F');
    await page.getByRole('button', { name: 'Draft bulk' }).click();
    const dialog = page.getByRole('dialog', { name: 'Draft bulk' });
    const first = dialog.getByRole('group', { name: 'Player 1 · Position player' });
    await expect(first.getByLabel('Gender')).toHaveValue('F');
    await expect(
      dialog.getByRole('group', { name: 'Player 2 · Pitcher' }).getByLabel('Gender'),
    ).toHaveValue('F');
    await first.getByLabel('First name').fill('Review');
    await first.getByLabel('Surname').fill('Prospect');
    await page.route(
      '**/api/manage/players/bulk',
      (route) => route.fulfill({ status: 409, json: { error: 'Try again.' } }),
      { times: 1 },
    );
    await dialog.getByRole('button', { name: 'Add batch to world pool' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Try again.');
    await expect(first.getByLabel('First name')).toHaveValue('Review');
    await dialog.getByRole('button', { name: 'Add batch to world pool' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Added 2 players to the world pool.')).toBeVisible();
    await expect(page).toHaveURL(`${world.url}/manage/players`);
  } finally {
    await world.close();
  }
});

test('schedule defaults to Hot Stove only after the current season has a champion', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/leagues/continental/schedule`);
    await expect(page.getByRole('tab', { name: 'Hot Stove' })).toHaveCount(0);
    world.db
      .prepare(
        "INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES('continental-1','[]','north-1')",
      )
      .run();
    await page.reload();
    const hotStove = page.getByRole('tab', { name: 'Hot Stove' });
    await expect(hotStove).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('No offseason activity yet.')).toBeVisible();
    await page.getByRole('tab', { name: 'Past', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Past', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await hotStove.click();
    await expect(page).toHaveURL(/panel=hot-stove/);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    world.db
      .prepare("UPDATE season_playoffs SET champion_team_id=NULL WHERE season_id='continental-1'")
      .run();
    await page.reload();
    await expect(hotStove).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Current', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  } finally {
    await world.close();
  }
});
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
    await page.getByRole('spinbutton', { name: 'Number of players' }).fill('1');
    await page.getByRole('button', { name: 'Draft bulk', exact: true }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('First name', { exact: true }).fill('Modal');
    await dialog.getByLabel('Surname', { exact: true }).fill('Player');
    await dialog.getByRole('button', { name: 'Add batch to world pool', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole('status').getByText('Added 1 player to the world pool.'),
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
    await expect(dialog.getByRole('img', { name: 'World map', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(dialog.getByLabel('World name')).toHaveValue('Modal Map World');
    await expect(dialog.getByLabel('Generation seed')).toHaveValue('14');
    await page.setViewportSize({ width: 390, height: 844 });
    await dialog.getByRole('button', { name: 'Create world', exact: true }).click();
    await expect(dialog.getByRole('img', { name: 'World map', exact: true })).toBeVisible();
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
  const world = await fixture(page, 'constant');
  try {
    await page.goto(`${world.url}/manage/leagues/continental`);
    const edit = page.getByRole('button', { name: 'Edit overrides', exact: true });
    const timeline = page.getByRole('img', { name: 'No rest window configured.' });
    const heading = page.getByRole('heading', { name: 'League playback', exact: true });
    await expect(timeline).toBeVisible();
    const headingBox = await heading.boundingBox();
    const editBox = await edit.boundingBox();
    const timelineBox = await timeline.boundingBox();
    expect(headingBox && editBox && timelineBox).toBeTruthy();
    expect(
      Math.abs(headingBox!.y + headingBox!.height / 2 - editBox!.y - editBox!.height / 2),
    ).toBeLessThan(12);
    expect(timelineBox!.y).toBeGreaterThan(headingBox!.y + headingBox!.height);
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
    await dialog.getByLabel('Override the world rest window').check();
    await dialog.getByLabel('Rest starts (local)').fill('22:30');
    await dialog.getByLabel('Rest ends (local)').fill('06:15');
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('img', { name: /Rest hours from 22:30 to 06:15/ })).toBeVisible();
    expect(
      world.db
        .prepare(
          "SELECT league_pitch_ms,round_pause_ms FROM league_playback_settings WHERE league_id='continental'",
        )
        .get(),
    ).toMatchObject({ league_pitch_ms: 8000, round_pause_ms: 45000 });
    await edit.click();
    await expect(delay).toHaveValue('8');
    await expect(dialog.getByLabel('Rest starts (local)')).toHaveValue('22:30');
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

test('confirms a league re-roll from the general section', async ({ page }) => {
  const world = await fixture(page);
  try {
    const player = () =>
      world.db.prepare("SELECT player FROM players WHERE id='north-1-b1'").get()?.player;
    const before = player();
    await page.goto(`${world.url}/manage/leagues/continental`);
    const action = page.getByRole('button', { name: 'Re-roll league', exact: true });
    await action.click();
    const dialog = page.getByRole('dialog', { name: 'Re-roll league' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(action).toBeFocused();
    expect(player()).toBe(before);
    let showProgress = false;
    await page.route('**/api/manage/leagues/continental/reroll', async (route) => {
      if (route.request().method() === 'POST') {
        showProgress = true;
        await route.continue();
      } else if (showProgress) {
        await route.fulfill({ json: { state: 'running', stage: 'replaying', completed: 12 } });
      } else {
        await route.continue();
      }
    });
    await action.click();
    await dialog.getByRole('button', { name: 'Re-roll league', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: '12 games replayed' })).toBeVisible();
    showProgress = false;
    await expect.poll(player).not.toBe(before);
    await expect(page.getByText('League re-roll completed.')).toBeVisible({ timeout: 15000 });
  } finally {
    await world.close();
  }
});
