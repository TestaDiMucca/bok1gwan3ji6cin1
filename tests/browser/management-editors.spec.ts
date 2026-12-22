import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { hashPassword } from '#server/application/management/passwords';
import { draftPlayer } from '#server/application/management/players/player-directory';
import { complementaryClubColor } from '#data/generation/club-colors';

async function fixture(page: Page, preciseRatings = false) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-editor-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short', mode: 'real-time', openingDate: '2099-01-01' });
  db.exec("UPDATE world_cities SET host_override='topLevel'");
  const password = 'editor browser test password';
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
  ).run(await hashPassword(password));
  const unsigned = draftPlayer(db, { role: 'batter', firstName: 'Unsigned', lastName: 'Reserve' });
  if (preciseRatings)
    db.prepare(
      "UPDATE players SET player=json_set(player,'$.battingProfile.contact',0.135,'$.battingProfile.power',-0.1875) WHERE id=?",
    ).run(unsigned.id);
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
      await page.close();
      app.server.closeAllConnections();
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test('manage teams lists editable clubs and opens the team editor', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .getByRole('navigation', { name: 'Manage' })
      .getByRole('link', { name: 'Teams' })
      .click();
    await expect(page).toHaveURL(`${world.url}/manage/teams`);
    await expect(page.getByRole('heading', { name: 'Teams', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Continental Baseball League' })).toBeVisible();
    const club = page.locator('a[href="/manage/teams/north-1"]');
    await club.focus();
    await club.press('Enter');
    await expect(page).toHaveURL(`${world.url}/manage/teams/north-1`);
    await expect(page.getByRole('button', { name: 'Edit Club identity' })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'Manage' }).getByRole('link', { name: 'Teams' }),
    ).toHaveAttribute('aria-current', 'page');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Edit Club identity' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await world.close();
  }
});

test('team quirk re-roll is available in management and the admin menu', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/teams/north-1`);
    await expect(page.getByRole('button', { name: 'Re-roll team quirks' })).toBeVisible();
    await page.goto(`${world.url}/teams/north-1`);
    await page.getByRole('button', { name: /actions for/i }).click();
    const action = page.getByRole('menuitem', { name: 'Re-roll team quirks' });
    await expect(action).toBeVisible();
    page.once('dialog', (dialog) => void dialog.accept());
    const saved = page.waitForResponse((response) =>
      response.url().endsWith('/players/reroll-quirks'),
    );
    await action.click();
    expect((await saved).status()).toBe(200);
  } finally {
    await world.close();
  }
});

test('front-office policy editor persists quirks and prevents conflicting choices', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/teams/north-1`);
    const general = page.getByRole('heading', { name: 'General', exact: true });
    await expect(general).toBeVisible();
    await expect(page.getByRole('button', { name: 'Schedule closure' })).toBeVisible();
    await page.getByRole('button', { name: 'Edit Front-office policy' }).click();
    const editor = page.getByRole('dialog', { name: 'Front-office policy' });
    const stingy = editor.getByLabel('Stingy', { exact: true });
    await stingy.check();
    await expect(editor.getByLabel('Big spender', { exact: true })).toBeDisabled();
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/manage/teams/north-1/front-office-policy') &&
        response.request().method() === 'PUT',
    );
    await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect
      .poll(async () =>
        (
          await page.request.get(`${world.url}/api/manage/teams/north-1/front-office-policy`)
        ).json(),
      )
      .toMatchObject({
        quirks: expect.arrayContaining([expect.objectContaining({ key: 'stingy' })]),
      });
  } finally {
    await world.close();
  }
});

test('league general contains scheduling and closure actions', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/leagues/continental`);
    const general = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'General', exact: true }) })
      .first();
    await expect(general.getByRole('heading', { name: 'Scheduling' })).toBeVisible();
    await expect(general.getByRole('button', { name: 'Schedule closure' })).toBeVisible();
    await expect(general.getByRole('button', { name: 'Edit overrides' })).toBeVisible();
  } finally {
    await world.close();
  }
});

test('farm assignment details hide the parent roster and use team roster statistics', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    const navigation = page.getByRole('navigation', { name: 'Manage' });
    await expect(navigation.locator('a').last()).toHaveText('Farm systems');
    await page.goto(`${world.url}/manage/teams/north-1`);
    await page.getByRole('button', { name: 'Edit Farm assignments' }).click();
    const dialog = page.getByRole('dialog', { name: 'Farm assignments' });
    await expect(dialog.locator('.farm-assignment-summary')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Parent roster' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    const farmRoster = dialog.locator('.farm-roster-list:visible');
    await expect(farmRoster.locator('strong').first()).toBeVisible();
    await expect(farmRoster.locator('.league-roster-stats').first()).toBeVisible();
    await expect(dialog.getByText('Assignment', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText('Employer', { exact: true })).toHaveCount(0);
    await page.goto(`${world.url}/teams/north-1?league=continental`);
    await expect(page.getByRole('tab', { name: 'Roster' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Schedule' })).toBeVisible();
  } finally {
    await world.close();
  }
});

test('team identity accepts an Inkscape-style logo', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/teams/north-1`);
    await page.getByRole('button', { name: 'Edit Club identity' }).click();
    const identity = page.getByRole('dialog', { name: 'Club identity' });
    await identity.getByRole('button', { name: 'Artwork', exact: true }).click();
    const logo =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M1 1h8v8z" style="fill:#5432ae;font-family:Silom;paint-order:stroke markers fill;stroke-dasharray:none"/></svg>';
    await identity.getByLabel('Upload SVG').setInputFiles({
      name: 'inkscape.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(logo),
    });
    await expect(identity.locator('img.portrait-sample-mark')).toHaveAttribute(
      'src',
      /^\/api\/artwork\//,
    );
    await expect(identity.getByLabel('Primary color')).toHaveValue('#5432ae');
    await expect(identity.getByLabel('Secondary color')).toHaveValue(
      complementaryClubColor('#5432ae'),
    );
    await identity.getByRole('button', { name: 'Save changes' }).click();
    await expect(identity).not.toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Edit Club identity' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Club identity' }).locator('img.portrait-sample-mark'),
    ).toHaveAttribute('src', /^\/api\/artwork\//);
  } finally {
    await world.close();
  }
});

test('team schedule link is in the next games card', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/teams/north-1`);
    await page.getByRole('tab', { name: 'Schedule', exact: true }).click();
    const games = page.getByRole('region', { name: 'Next five games' });
    const link = games.getByRole('link', { name: 'Full team schedule' });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', /schedule\?team=north-1/);
    const colors = await link.evaluate((element) => {
      const style = getComputedStyle(element);
      return { color: style.color, background: style.backgroundColor };
    });
    expect(colors.color).not.toBe(colors.background);
    await expect(page.getByRole('button', { name: 'More' }).locator('svg')).toBeVisible();
  } finally {
    await world.close();
  }
});

test('manage players filters by team and unsigned players', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/players`);
    const team = page.getByRole('combobox', { name: 'Team', exact: true });
    await expect(team.locator('option[value="team:north-1"]')).toHaveCount(1);
    const search = page.getByLabel('Player name', { exact: true });
    const apply = page.getByRole('button', { name: 'Apply filters' });
    await apply.scrollIntoViewIfNeeded();
    const searchBox = (await search.boundingBox())!;
    const teamBox = (await team.boundingBox())!;
    const applyBox = (await apply.boundingBox())!;
    expect(searchBox.height).toBeCloseTo(applyBox.height, 0);
    expect(teamBox.height).toBeCloseTo(applyBox.height, 0);
    expect(searchBox.y + searchBox.height).toBeCloseTo(applyBox.y + applyBox.height, 0);
    expect(teamBox.y + teamBox.height).toBeCloseTo(applyBox.y + applyBox.height, 0);
    await team.selectOption('unsigned');
    await apply.click();
    await expect(page.getByRole('link', { name: 'Unsigned Reserve' })).toBeVisible();
    await team.selectOption('team:north-1');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page.getByRole('link', { name: 'Unsigned Reserve' })).toHaveCount(0);
    await expect(page.locator('a[href^="/manage/teams/north-1/players/"]').first()).toBeVisible();
    const result = await (
      await page.request.get(`${world.url}/api/manage/players?team=team%3Anorth-1`)
    ).json();
    expect(result.entries.length).toBeGreaterThan(0);
    expect(
      result.entries.every(
        (player: { club: { id: string }; stats?: unknown }) =>
          player.club.id === 'north-1' && !('stats' in player),
      ),
    ).toBe(true);
    const detail = await (await page.request.get(`${world.url}/api/manage/teams/north-1`)).json();
    expect(detail).not.toHaveProperty('stats');
    await page.reload();
    await expect(team).toHaveValue('team:north-1');
    await team.selectOption('');
    await page.getByLabel('Player name').fill('Unsigned Reserve');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page.getByRole('link', { name: 'Unsigned Reserve' })).toBeVisible();
  } finally {
    await world.close();
  }
});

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

test('defensive positioning limits persist in the season draft', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/leagues/continental`);
    const edit = page.getByRole('button', { name: 'Edit Season draft' });
    await edit.click();
    const dialog = page.getByRole('dialog', { name: 'Season draft' });
    const positioning = dialog.getByLabel('Defensive positioning');
    await expect(positioning).toHaveValue('small-shifts');
    await positioning.selectOption('standard');
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await edit.click();
    await expect(positioning).toHaveValue('standard');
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
    await expect(
      page.getByRole('button', { name: 'Retract scheduled season', exact: true }),
    ).toBeVisible();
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

test('saves precise player ratings untouched and capitalizes club abbreviations on blur', async ({
  page,
}) => {
  const world = await fixture(page, true);
  try {
    await page.goto(`${world.url}/manage/players/${world.unsigned.id}`);
    await page.getByRole('button', { name: 'Edit Skills and traits' }).click();
    const player = page.getByRole('dialog', { name: 'Skills and traits' });
    await expect(player.getByRole('spinbutton', { name: 'Contact', exact: true })).toHaveValue(
      '0.135',
    );
    await expect(player.getByRole('spinbutton', { name: 'Power', exact: true })).toHaveValue(
      '-0.1875',
    );
    await player.getByRole('spinbutton', { name: 'Power', exact: true }).fill('-0.18');
    const save = page.waitForResponse(
      (response) =>
        response.url().includes(`/manage/players/${world.unsigned.id}`) &&
        response.request().method() === 'PUT',
    );
    await player.getByRole('button', { name: 'Save changes', exact: true }).click();
    expect((await save).ok()).toBe(true);
    await expect(player).not.toBeVisible();
    const saved = await (
      await page.request.get(`${world.url}/api/manage/players/${world.unsigned.id}`)
    ).json();
    expect(saved.player.profile.battingProfile).toMatchObject({ contact: 0.135, power: -0.18 });
    await page.goto(`${world.url}/manage/teams/north-1`);
    await page.getByRole('button', { name: 'Edit Club identity' }).click();
    const club = page.getByRole('dialog', { name: 'Club identity' });
    const abbreviation = club.getByLabel('Abbreviation');
    await abbreviation.fill('abc3');
    await abbreviation.blur();
    await expect(abbreviation).toHaveValue('ABC3');
  } finally {
    await world.close();
  }
});

test('player general confirms a full reroll before changing the profile', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/players/${world.unsigned.id}`);
    await expect(page.getByRole('heading', { name: 'General', exact: true })).toBeVisible();
    const reroll = page.getByRole('button', { name: 'Re-roll player', exact: true });
    page.once('dialog', (dialog) => void dialog.dismiss());
    await reroll.click();
    const before = await (
      await page.request.get(`${world.url}/api/manage/players/${world.unsigned.id}`)
    ).json();
    expect(before.player.revision).toBe(world.unsigned.revision);
    page.once('dialog', (dialog) => void dialog.accept());
    const saved = page.waitForResponse(
      (response) => response.url().endsWith('/reroll') && response.request().method() === 'POST',
    );
    await reroll.click();
    expect((await saved).ok()).toBe(true);
    await expect(page.getByRole('button', { name: 'Edit Skills and traits' })).toBeVisible();
  } finally {
    await world.close();
  }
});

test('assigns and edits a team manager without changing the published assignment', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/teams/north-1`);
    const before = await (await page.request.get(`${world.url}/api/manage/teams/north-1`)).json();
    expect(before.currentManager).toBeTruthy();
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const manager = page
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: 'Manager', exact: true }) });
      await expect(manager).toContainText(before.currentManager.name);
      await expect(manager).toBeVisible();
    }
    await page.getByRole('button', { name: 'Edit Manager', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Manager' });
    const selector = dialog.getByRole('combobox', { name: 'Next season', exact: true });
    const options = await selector
      .locator('option')
      .evaluateAll((values: HTMLOptionElement[]) =>
        values.map(({ value, text }) => ({ value, text })),
      );
    const alternate = options.find(({ value }) => value && value !== before.currentManager.id)!;
    expect(alternate).toBeTruthy();
    await selector.selectOption(alternate.value);
    await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit Manager', exact: true })).toBeEnabled();
    const staged = await (await page.request.get(`${world.url}/api/manage/teams/north-1`)).json();
    expect(staged.currentManager.id).toBe(before.currentManager.id);
    expect(staged.draftManager).toBe(alternate.value);
    await page.getByRole('button', { name: 'Edit Manager', exact: true }).click();
    await dialog.getByRole('button', { name: 'Edit manager', exact: true }).click();
    const screen = dialog.locator('.editor-screen:not([hidden])');
    await screen.getByLabel('Name', { exact: true }).fill('Edited Team Manager');
    await screen.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(dialog.getByRole('combobox', { name: 'Next season', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close editor' }).click();
    await expect(
      page
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: 'Manager', exact: true }) }),
    ).toContainText('Edited Team Manager');
  } finally {
    await world.close();
  }
});

test('team jersey styles save and restore with team colors', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/teams/north-1`);
    for (const [style, label] of [
      ['4', 'Pinstripes'],
      ['5', 'Center Stripe'],
      ['6', 'Plain Secondary'],
      ['7', 'Collar'],
    ] as const) {
      await page.getByRole('button', { name: 'Edit Club identity' }).click();
      const editor = page.getByRole('dialog', { name: 'Club identity' });
      await editor.getByRole('button', { name: 'Artwork', exact: true }).click();
      await editor.getByRole('combobox', { name: 'Jersey style' }).selectOption({ label });
      await expect(
        editor
          .getByRole('img', { name: 'Club uniform preview' })
          .locator(`[data-asset="jerseys/${style}.svg"]`),
      ).toBeVisible();
      await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
      await expect(editor).not.toBeVisible();
      await page.reload();
      const team = await (await page.request.get(`${world.url}/api/manage/teams/north-1`)).json();
      expect(team.team.jerseyStyle).toBe(style);
    }
  } finally {
    await world.close();
  }
});

test('failed team refresh keeps the editor usable and retries without another write', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.goto(`${world.url}/manage/teams/north-1`);
    await page.getByRole('button', { name: 'Edit Club identity' }).click();
    const dialog = page.getByRole('dialog', { name: 'Club identity' });
    await dialog.getByLabel('Name', { exact: true }).fill('Updated North Club');
    let writes = 0;
    let fail = true;
    await page.route('**/api/manage/teams/north-1', async (route) => {
      if (route.request().method() === 'PUT') writes++;
      else if (route.request().method() === 'GET' && fail) {
        await route.fulfill({ status: 503, json: { error: 'Refresh unavailable' } });
        return;
      }
      await route.continue();
    });
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Refresh unavailable')).toBeVisible();
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'Updated North Club', level: 1 })).toBeVisible();
    expect(writes).toBe(1);
  } finally {
    await world.close();
  }
});

test('a failed optional editor chunk leaves navigation and reload available', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.route('**/assets/manage-teams-*.js', (route) => route.abort());
    await page.goto(`${world.url}/manage/teams/north-1`);
    await expect(page.getByRole('alert')).toContainText(/could not|failed|reload/i);
    await expect(page.getByRole('button', { name: /reload/i })).toBeVisible();
    await page.unroute('**/assets/manage-teams-*.js');
    await page.getByRole('button', { name: /reload/i }).click();
    await expect(page.getByRole('button', { name: 'Edit Club identity' })).toBeVisible();
  } finally {
    await world.close();
  }
});

for (const first of ['identity', 'roster'] as const) {
  test(`team ${first} save waits for refresh before opening its sibling`, async ({ page }) => {
    const world = await fixture(page);
    try {
      await page.goto(`${world.url}/manage/teams/north-1`);
      const identity = page.getByRole('button', { name: 'Edit Club identity' });
      const roster = page.getByRole('button', { name: 'Edit Lineup and rotation' });
      await expect(identity).toBeEnabled();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started!: () => void;
      const refreshing = new Promise<void>((resolve) => {
        started = resolve;
      });
      let hold = true;
      await page.route('**/api/manage/teams/north-1', async (route) => {
        if (route.request().method() === 'GET' && hold) {
          started();
          await gate;
        }
        await route.continue();
      });
      await (first === 'identity' ? identity : roster).click();
      const dialog = page.getByRole('dialog');
      if (first === 'identity')
        await dialog.getByLabel('Name', { exact: true }).fill('North Updated');
      await dialog.getByRole('button', { name: 'Save changes' }).click();
      await refreshing;
      await expect(first === 'identity' ? roster : identity).toBeDisabled();
      hold = false;
      release();
      const sibling = first === 'identity' ? roster : identity;
      await expect(sibling).toBeEnabled();
      await sibling.click();
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PUT' && response.url().includes('/manage/teams/north-1'),
      );
      await dialog.getByRole('button', { name: 'Save changes' }).click();
      expect((await saved).ok()).toBe(true);
      await expect(dialog).toHaveCount(0);
    } finally {
      await world.close();
    }
  });
}

for (const mode of ['light', 'dark'] as const) {
  test(`pitch arsenals preview and confirm in ${mode} mode`, async ({ page }) => {
    const world = await fixture(page);
    try {
      await page.setViewportSize(
        mode === 'light' ? { width: 1440, height: 900 } : { width: 390, height: 844 },
      );
      await page.evaluate((value) => localStorage.setItem('the-baseball.color-mode', value), mode);
      await page.goto(`${world.url}/manage/teams/north-1`);
      await expect(page.locator('html')).toHaveAttribute('data-color-mode', mode);
      await page.getByRole('button', { name: 'Pitch arsenals', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Pitch arsenals' });
      await expect(dialog).toBeVisible();
      const pitcher = dialog
        .getByRole('group', { name: 'Select pitchers' })
        .getByRole('checkbox')
        .first();
      await pitcher.focus();
      await page.keyboard.press('Space');
      await dialog.getByLabel('Replace existing pitches and values').check();
      await dialog.getByRole('button', { name: 'Preview arsenals' }).click();
      await expect(dialog.getByRole('list')).toBeVisible();
      await expect(dialog.getByText(/Pitch quality/).first()).toBeVisible();
      page.once('dialog', (confirmation) => void confirmation.dismiss());
      await dialog.getByRole('button', { name: 'Apply arsenals' }).click();
      await expect(dialog.getByRole('list')).toBeVisible();
      page.once('dialog', (confirmation) => void confirmation.accept());
      const saved = page.waitForResponse(
        (response) =>
          response.url().endsWith('/players/arsenals') && response.request().method() === 'POST',
      );
      await dialog.getByRole('button', { name: 'Apply arsenals' }).click();
      expect((await saved).ok()).toBe(true);
      await expect(dialog.getByRole('list')).toHaveCount(0);
    } finally {
      await world.close();
    }
  });
}

test('pitch quality editing can clear optional values', async ({ page }) => {
  const world = await fixture(page);
  try {
    const team = (await (
      await page.request.get(`${world.url}/api/manage/teams/north-1`)
    ).json()) as {
      players: { id: string; role: string }[];
    };
    const pitcher = team.players.find(({ role }) => role === 'pitcher')!;
    await page.goto(`${world.url}/manage/teams/north-1/players/${pitcher.id}`);
    await page.getByRole('button', { name: 'Edit Skills and traits' }).click();
    const dialog = page.getByRole('dialog', { name: 'Skills and traits' });
    await dialog.getByRole('button', { name: 'Options' }).click();
    const repertoire = dialog.getByRole('group', { name: 'Pitch repertoire' });
    const quality = repertoire.getByLabel('Pitch quality').first();
    const usage = repertoire.getByLabel('Usage weight').first();
    await quality.fill('0.75');
    await usage.fill('');
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/players/${pitcher.id}`) && response.request().method() === 'PUT',
    );
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    expect((await saved).ok()).toBe(true);
    const data = (await (
      await page.request.get(`${world.url}/api/manage/teams/north-1/players/${pitcher.id}`)
    ).json()) as {
      player: { profile: { repertoire: { quality?: number; usage?: number }[] } };
    };
    expect(data.player.profile.repertoire[0].quality).toBe(0.75);
    expect(data.player.profile.repertoire[0].usage).toBeUndefined();
  } finally {
    await world.close();
  }
});
