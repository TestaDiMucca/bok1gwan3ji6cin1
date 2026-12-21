import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { hashPassword } from '#server/application/management/passwords';
import { draftPlayer } from '#server/application/management/players/player-directory';
import { associatePlayer } from '#server/baseball/players/memberships';

async function fixture(page: Page, constant = false) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-creation-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, {
    seed: 81,
    preset: 'short',
    ...(constant
      ? { mode: 'constant' as const }
      : { mode: 'real-time' as const, openingDate: '2099-01-01' }),
  });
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
    directory,
    url,
    unsigned,
    async close() {
      await page.close();
      app.server.closeAllConnections();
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

test('a delayed setup preview locks editing until the request completes', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    let requests = 0;
    await page.route('**/api/manage/league-creations/preview', async (route) => {
      requests++;
      started();
      await gate;
      await route.continue();
    });
    const preview = dialog.getByRole('button', { name: 'Generate setup preview', exact: true });
    const locale = dialog.getByRole('combobox', { name: 'Locale', exact: true });
    await preview.click();
    await requestStarted;
    await expect(preview).toBeDisabled();
    await expect(locale).toBeDisabled();
    release();
    await expect(locale).toBeEnabled();
    expect(requests).toBe(1);
  } finally {
    await world.close();
  }
});

test('explains unsaved club edits after returning from the editor', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Generate setup preview' }).click();
    const club = dialog.getByRole('region', { name: 'Teams and cities' }).locator('li').first();
    await club.getByRole('button', { name: 'Edit Club setup' }).click();
    const editor = dialog.locator('.editor-screen:not([hidden])');
    await editor.getByLabel('Motto', { exact: true }).fill('Unsaved motto');
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    const complete = dialog.getByRole('button', { name: 'Complete setup' });
    const save = dialog.getByRole('button', { name: 'Save draft' });
    await expect(complete).toBeDisabled();
    await expect(save).toBeDisabled();
    await dialog.getByRole('combobox', { name: 'Setup view' }).selectOption('wizard');
    await dialog.getByRole('button', { name: '3. Teams and cities' }).click();
    await expect(complete).toBeDisabled();
    await expect(save).toBeDisabled();
    await complete.locator('..').focus();
    await expect(page.getByRole('tooltip')).toContainText(
      'Choose Done in these editors first: Club setup',
    );
    await club.getByRole('button', { name: 'Edit Club setup' }).click();
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    const second = dialog.getByRole('region', { name: 'Teams and cities' }).locator('li').nth(1);
    await second.getByRole('button', { name: 'Edit Club setup' }).click();
    await dialog
      .locator('.editor-screen:not([hidden])')
      .getByLabel('Motto', { exact: true })
      .fill('Second edit');
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await second.getByRole('button', { name: 'Edit Club setup' }).click();
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(complete).toBeDisabled();
    await expect(save).toBeDisabled();
    await club.getByRole('button', { name: 'Edit Club setup' }).click();
    await expect(editor.getByLabel('Motto', { exact: true })).toHaveValue('Unsaved motto');
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(complete).toBeEnabled();
    await expect(save).toBeEnabled();
    await dialog.getByRole('combobox', { name: 'Setup view' }).selectOption('direct');
    await expect(complete).toBeEnabled();
    await expect(save).toBeEnabled();
  } finally {
    await world.close();
  }
});

test('groups setup settings and exposes rule explanations in tooltips', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const setup = dialog.getByRole('group', { name: 'Setup options' });
    for (const width of [1280, 960]) {
      await page.setViewportSize({ width, height: 800 });
      const controls = [
        setup.getByRole('combobox', { name: 'Setup view' }),
        setup.getByRole('button', { name: 'Refresh choices' }),
        setup.getByRole('combobox', { name: 'Template' }),
        setup.getByRole('button', { name: 'Generate setup preview' }),
      ];
      const boxes = await Promise.all(controls.map((control) => control.boundingBox()));
      const first = boxes[0]!;
      for (const box of boxes) {
        expect(box).not.toBeNull();
        expect(box!.height).toBeCloseTo(first.height, 0);
        expect(box!.y + box!.height).toBeCloseTo(first.y + first.height, 0);
      }
    }
    for (const name of [
      'Setup options',
      'League details',
      'Branding',
      'Generation settings',
      'Season format',
      'Playing rules',
      'Setup summary',
    ]) {
      await expect(dialog.getByRole('group', { name, exact: true })).toBeVisible();
    }
    await expect(
      dialog.getByRole('region', { name: 'Format and divisions' }).getByRole('group', {
        name: 'Divisions',
        exact: true,
      }),
    ).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Classification' }).selectOption('moon');
    const help = dialog.getByRole('button', {
      name: 'Help for Allow the DH to cover a fielding position',
    });
    await help.scrollIntoViewIfNeeded();
    await help.focus();
    await expect(help).toBeFocused();
    await help.hover();
    await expect(help).toHaveAttribute('data-state', /open/);
    await expect(page.getByRole('tooltip')).toContainText('best eligible position');
    await dialog.getByRole('combobox', { name: 'Setup view' }).selectOption('wizard');
    await expect(dialog.getByRole('group', { name: 'Season format' })).toBeHidden();
    await dialog.getByRole('button', { name: '2. Format and divisions' }).click();
    await expect(dialog.getByRole('group', { name: 'Season format' })).toBeVisible();
    await dialog.getByRole('button', { name: '4. Review' }).click();
    await expect(dialog.getByRole('group', { name: 'Setup summary' })).toBeVisible();
  } finally {
    await world.close();
  }
});

test('shows published Moon lineup rules in the league and its games at public widths', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const world = await fixture(page, true);
  try {
    const season = readSeason(world.db, 'continental')!;
    world.db.prepare("UPDATE leagues SET classification='moon' WHERE id=?").run(season.leagueId);
    const original = JSON.parse(season.rules);
    const configurations = [
      {
        designatedHitter: true,
        generalDesignatedHitter: true,
        continuousBattingOrder: false,
        label: 'Designated hitter may cover a fielding position',
      },
      {
        designatedHitter: false,
        generalDesignatedHitter: false,
        continuousBattingOrder: true,
        label: 'Continuous batting order',
      },
    ];
    for (const [index, { label, ...options }] of configurations.entries()) {
      world.db
        .prepare("UPDATE seasons SET classification='moon',rules=? WHERE id=?")
        .run(JSON.stringify({ ...original, ...options }), season.id);
      await fastForwardLeague(world.db, join(world.directory, 'world.sqlite'), {
        leagueId: season.leagueId,
        limit: { kind: 'through-slate', slate: index + 1 },
        signal: new AbortController().signal,
        slatePauseMs: 0,
      });
      const game = world.db
        .prepare('SELECT id FROM scheduled_games WHERE season_id=? AND slate=? ORDER BY id LIMIT 1')
        .get(season.id, index + 1)!;
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(`${world.url}/leagues/${season.leagueId}`);
        const rules = page.getByRole('heading', { name: 'League rules' }).locator('..');
        await expect(rules.getByText(label, { exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        await page.goto(`${world.url}/leagues/${season.leagueId}/games/${String(game.id)}`);
        await expect(page.getByRole('region', { name: 'Game details' })).toContainText(label);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
      }
    }
  } finally {
    await world.close();
  }
});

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

test('edits Moon playing rules in the creation draft and clears them when changing class', async ({
  page,
}) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog
      .getByRole('combobox', { name: 'Classification', exact: true })
      .selectOption('moon');
    const regulation = dialog.getByRole('combobox', { name: 'Regulation innings', exact: true });
    await expect(regulation).toHaveValue('9');
    await regulation.selectOption('7');
    await dialog.getByRole('checkbox', { name: 'Enable mercy rule', exact: true }).check();
    await dialog.getByRole('spinbutton', { name: 'Run margin', exact: true }).fill('12');
    await dialog
      .getByRole('combobox', { name: 'Apply after completed inning', exact: true })
      .selectOption('4');
    await dialog.getByRole('checkbox', { name: 'Apply in postseason', exact: true }).check();
    const dh = dialog.getByRole('checkbox', { name: 'Designated hitter', exact: true });
    const generalDh = dialog.getByRole('checkbox', {
      name: /Allow the DH to cover a fielding position/,
    });
    const continuous = dialog.getByRole('checkbox', { name: /Use continuous batting order/ });
    await dh.check();
    await generalDh.check();
    await expect(continuous).toBeDisabled();
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();

    const saved = JSON.parse(
      String(
        world.db.prepare('SELECT configuration FROM league_creation_drafts').get()!.configuration,
      ),
    );
    expect(saved.classification).toBe('moon');
    expect(saved.season.rules).toMatchObject({
      regulationInnings: 7,
      mercyRule: { runsAhead: 12, afterInning: 4, postseason: true },
      designatedHitter: true,
      generalDesignatedHitter: true,
    });

    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(regulation).toHaveValue('7');
    await expect(generalDh).toBeChecked();
    await dh.uncheck();
    await expect(generalDh).not.toBeChecked();
    await continuous.check();
    await expect(generalDh).toBeDisabled();
    const classification = dialog.getByRole('combobox', { name: 'Classification', exact: true });
    await classification.selectOption('earth');
    await expect(regulation).toHaveCount(0);
    await classification.selectOption('moon');
    await expect(regulation).toHaveValue('9');
    await expect(
      dialog.getByRole('checkbox', { name: 'Enable mercy rule', exact: true }),
    ).not.toBeChecked();
    await expect(continuous).not.toBeChecked();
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
    await page.getByRole('button', { name: 'Schedule season', exact: true }).click();
    const scheduling = page.getByRole('dialog');
    await expect(scheduling.getByRole('heading', { name: 'Preview calendar' })).toBeVisible();
    await expect(scheduling.getByRole('button', { name: 'Confirm scheduling' })).toBeEnabled();
    await scheduling.getByRole('button', { name: 'Cancel' }).click();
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
    await page.getByRole('button', { name: 'Schedule season' }).click();
    const scheduling = page.getByRole('dialog');
    await scheduling.getByRole('button', { name: /This month/ }).click();
    await expect(scheduling.getByRole('button', { name: 'Confirm scheduling' })).toBeEnabled();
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

test('changes the ecosystem of a staged league and displays its icon', async ({ page }) => {
  const world = await fixture(page);
  try {
    await page.getByRole('button', { name: 'Create league', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(page.getByRole('heading', { name: 'Shared competitions' })).toHaveCount(0);
    await dialog.getByRole('combobox', { name: 'Template' }).selectOption('isles');
    await dialog.getByRole('button', { name: 'Generate setup preview' }).click();
    await expect(dialog.getByRole('button', { name: 'Edit staff' }).first()).toBeVisible();
    page.once('dialog', (confirmation) => void confirmation.accept());
    await dialog.getByRole('combobox', { name: 'Ecosystem' }).selectOption('women');
    await expect(dialog.getByRole('combobox', { name: 'Ecosystem' })).toHaveValue('women');
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect
      .poll(() => {
        const row = world.db.prepare('SELECT configuration FROM league_creation_drafts').get();
        return row ? JSON.parse(String(row.configuration)).ecosystem : undefined;
      })
      .toBe('women');
    const row = world.db.prepare('SELECT configuration FROM league_creation_drafts').get()!;
    const config = JSON.parse(String(row.configuration));
    expect(
      config.teams
        .flatMap((team: { players: { profile?: { gender: string } }[] }) =>
          team.players.map((player) => player.profile?.gender),
        )
        .every((gender: string | undefined) => gender === 'F'),
    ).toBe(true);
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await dialog.getByRole('button', { name: 'Complete setup' }).click();
    await expect(page).toHaveURL(/\/manage\/leagues\/[^/]+$/);
    await page.goto(`${world.url}/manage/leagues`);
    await expect(page.getByRole('img', { name: 'Women’s' }).first()).toBeVisible();
    await page.goto(`${world.url}/leagues`);
    await expect(page.getByRole('img', { name: 'Men’s' }).first()).toBeVisible();
  } finally {
    await world.close();
  }
});
