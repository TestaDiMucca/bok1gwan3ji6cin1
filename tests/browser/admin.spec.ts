import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';

test('admin can save pacing and confirm a backed-up reset and reseed while the host is running', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-browser-admin-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 42, preset: 'short' });
  initializeLeague(db, { seed: 43, preset: 'short', league: 'coastal' });
  db.exec("UPDATE seasons SET engine=5, scorer_version=3, tuning_profile='standard-v5'");
  const recordedEngine = db.prepare(
    "SELECT inputs ->> '$.engine' AS engine FROM league_game_runs WHERE game_id='continental-1-regular-1-1'",
  );
  const app = buildApp({
    dataDirectory: directory,
    leaguePacing: { pitchMs: 60_000, slatePauseMs: 60_000 },
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });

  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await expect.poll(() => recordedEngine.get()?.engine).toBe(5);
    await page.goto(`${url}/admin`);
    await expect(page).toHaveURL(`${url}/sign-in`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('admin reset browser password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page).toHaveURL(`${url}/admin`);
    const tools = page.getByRole('region', { name: 'Tools' });
    const toolRows = tools.locator('.management-tool-row');
    await expect(toolRows).toHaveCount(6);
    expect(
      await toolRows.first().evaluate((element) => getComputedStyle(element).gridTemplateColumns),
    ).toMatch(/^\d+(?:\.\d+)?px \d+(?:\.\d+)?px \d+(?:\.\d+)?px$/);
    const otherTools = page.getByRole('region', { name: 'Other tools' });
    await expect(otherTools.getByRole('link', { name: 'Play scenarios' })).toHaveAttribute(
      'href',
      '/exhibition/scenarios',
    );
    await expect(otherTools.getByRole('link', { name: 'Portrait preview' })).toHaveAttribute(
      'href',
      '/exhibition/portraits',
    );

    const player = db.prepare('SELECT id FROM club_roster ORDER BY id LIMIT 1').get()?.id;
    db.prepare("UPDATE players SET player=json_remove(player,'$.traits') WHERE id=?").run(player!);
    await page.getByRole('button', { name: 'Player traits', exact: true }).click();
    await expect(page.getByText('Regenerated traits for 1 player.')).toBeVisible();
    expect(
      db
        .prepare("SELECT player ->> '$.traits.composure' AS composure FROM club_roster WHERE id=?")
        .get(player!)?.composure,
    ).toEqual(expect.any(Number));

    const legacy = db
      .prepare(
        `SELECT id,player ->> '$.secondaryPositions' AS positions FROM club_roster
      WHERE player ->> '$.position'='CF' AND json_array_length(player,'$.secondaryPositions')=1 ORDER BY id LIMIT 1`,
      )
      .get()!;
    db.prepare(
      "UPDATE players SET player=json_remove(player,'$.secondaryPositions') WHERE id=?",
    ).run(legacy.id);
    await page.getByLabel('Player trait operation').selectOption('secondary-positions');
    const backfill = page.getByRole('button', { name: 'Player traits', exact: true });
    await backfill.click();
    await expect(page.getByText('Added secondary positions for 1 player.')).toBeVisible();
    expect(
      db
        .prepare(
          "SELECT player ->> '$.secondaryPositions' AS positions FROM club_roster WHERE id=?",
        )
        .get(legacy.id)?.positions,
    ).toBe(legacy.positions);
    await backfill.click();
    await expect(page.getByText('Added secondary positions for 0 players.')).toBeVisible();

    await page.goto(`${url}/manage/world`);
    const globalPlayback = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Playback settings', exact: true }) });
    const pitchDelay = globalPlayback.getByLabel('League pitch delay (s)', { exact: true });
    await expect(pitchDelay).toHaveAttribute('min', '1');
    await expect(pitchDelay).toHaveAttribute('step', '0.1');
    await expect(
      globalPlayback.getByLabel('Break between rounds (s)', { exact: true }),
    ).toHaveAttribute('step', '1');
    await expect(
      globalPlayback.getByLabel('Exhibition pitch delay (s)', { exact: true }),
    ).toHaveAttribute('step', '0.1');
    await expect(globalPlayback.getByLabel('Pregame warmup (s)', { exact: true })).toHaveAttribute(
      'step',
      '1',
    );
    await pitchDelay.fill('50');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(globalPlayback.getByText('Saved.', { exact: true })).toBeVisible();
    await page.reload();
    await expect(pitchDelay).toHaveValue('50');
    await expect(
      page.getByRole('heading', { name: 'League playback overrides', exact: true }),
    ).toHaveCount(0);
    expect(recordedEngine.get()?.engine).toBe(5);
    await page.goto(`${url}/admin`);
    await page
      .getByLabel('League round')
      .selectOption({ label: 'Continental Baseball League · Round 1' });
    await page.getByRole('button', { name: 'Force simulation', exact: true }).click();
    await expect(page.getByText('Round 1 finished. 5 games finalized.')).toBeVisible();
    await expect(page.getByLabel('League round')).toContainText('Round 2');
    expect(
      db
        .prepare(
          `SELECT c.resume_at-max(r.completed_at) AS delay FROM league_clock c
      JOIN scheduled_games g ON g.season_id=c.season_id AND g.slate=1
      JOIN league_game_results r ON r.game_id=g.id WHERE c.season_id='continental-1'`,
        )
        .get()?.delay,
    ).toBe(60_000);

    const maintenance = page
      .getByRole('region', { name: 'Tools' })
      .locator('.management-tool-row')
      .filter({ has: page.getByRole('button', { name: 'Season maintenance', exact: true }) });
    await maintenance.getByLabel('Season maintenance operation').selectOption('reset');
    const openMaintenance = maintenance.getByRole('button', {
      name: 'Season maintenance',
      exact: true,
    });
    await openMaintenance.click();
    const dialog = page.getByRole('dialog', { name: 'Reset current seasons' });
    await expect(dialog.getByRole('button', { name: 'Reset current seasons' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(openMaintenance).toBeFocused();
    await openMaintenance.click();
    await dialog.getByLabel('Type RESET to confirm').fill('RESET');
    await dialog.getByLabel('Skip the backup for this reset').check();
    await dialog.getByRole('button', { name: 'Reset current seasons' }).click();
    await expect(page.getByText('Current seasons reset. Backup skipped.')).toBeVisible();
    await expect.poll(() => recordedEngine.get()?.engine).toBe(currentSeasonEngine.engine);

    await maintenance.getByLabel('Season maintenance operation').selectOption('reseed');
    await openMaintenance.click();
    const reseed = page.getByRole('dialog', { name: 'Reseed leagues' });
    await reseed.getByLabel('Generation seed').fill('814');
    await reseed.getByLabel('Type RESEED to confirm').fill('RESEED');
    await reseed.getByRole('button', { name: 'Reseed leagues' }).click();
    await expect(page.getByText(/Done\. Backup saved/)).toBeVisible();
    expect(readdirSync(join(directory, 'backups'))).toHaveLength(1);
    await page.goto(`${url}/leagues`);
    await expect(page.getByRole('link', { name: 'Coastal Baseball League' })).toBeVisible();
  } finally {
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('commissioner can apply a new club palette and edit a capped or uncapped player portrait', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-browser-artwork-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 42, preset: 'short' });
  const team = String(db.prepare('SELECT id FROM teams ORDER BY id LIMIT 1').get()?.id);
  const player = String(
    db.prepare('SELECT id FROM club_roster WHERE team_id=? ORDER BY slot LIMIT 1').get(team)?.id,
  );
  const app = buildApp({
    dataDirectory: directory,
    leaguePacing: { pitchMs: 60_000, slatePauseMs: 60_000 },
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  const logo =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">' +
    '<rect width="10" height="10" fill="#5432ae"/><circle cx="5" cy="5" r="3" fill="#2aad91"/></svg>';

  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/teams/${team}`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('local artwork verification');
    await page.getByRole('button', { name: 'Save changes' }).click();

    await page.getByRole('button', { name: 'Edit Club identity' }).click();
    const identity = page.getByRole('dialog', { name: 'Club identity', exact: true });
    await identity.getByLabel('Primary color').fill('#5432ae');
    await identity.getByLabel('Secondary color').fill('#2aad91');
    const mark = identity.locator('svg.portrait-sample-mark');
    await expect(mark.locator('[data-fill="ink"]')).toHaveCSS('fill', 'rgb(84, 50, 174)');
    await expect(mark.locator('[data-fill="secondary"]')).toHaveCSS('fill', 'rgb(42, 173, 145)');
    await identity.getByRole('button', { name: 'Artwork', exact: true }).click();
    await identity.getByLabel('Upload SVG').setInputFiles({
      name: 'new-mark.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(logo),
    });
    await expect(identity.locator('input[name="primaryColor"]')).toHaveValue('#5432ae');
    await expect(identity.locator('input[name="secondaryColor"]')).toHaveValue('#2aad91');
    await identity.getByLabel('Cap style').selectOption('2');
    await identity.getByLabel('Jersey style').selectOption('3');
    const uniform = identity.getByRole('img', { name: 'Club uniform preview' });
    const cap = uniform.locator('[data-asset="caps/2/piece.svg"]');
    await expect(cap.locator('[data-fill="primary"]').first()).toHaveCSS(
      'fill',
      'rgb(84, 50, 174)',
    );
    await expect(cap.locator('[data-fill="secondary"]').first()).toHaveCSS(
      'fill',
      'rgb(42, 173, 145)',
    );
    await expect(uniform.locator('[data-asset="jerseys/3/piece.svg"]')).toBeVisible();
    await identity.getByRole('button', { name: 'Save changes' }).click();
    await expect
      .poll(() =>
        db
          .prepare(
            'SELECT primary_color AS color,cap_style AS cap,jersey_style AS jersey FROM teams WHERE id=?',
          )
          .get(team),
      )
      .toEqual({ color: '#5432ae', cap: '2', jersey: '3' });
    await page.goto(`${url}/league/teams/${team}`);
    await expect(page.locator('h2 svg.portrait-sample-mark')).toBeVisible();
    await expect(page.locator('h2 img.portrait-sample-mark')).toHaveCount(0);
    await expect(
      page.locator('.roster-portrait svg [data-asset="caps/1/piece.svg"]').first(),
    ).toBeVisible();

    await page.goto(`${url}/manage/leagues/continental`);
    await page.getByRole('button', { name: 'Edit Season draft' }).click();
    const assignment = page.locator('.management-club-assignment').first();
    const divisionBounds = await assignment.getByLabel('Division').boundingBox();
    const cityBounds = await assignment.getByLabel('City').boundingBox();
    expect(divisionBounds).toBeTruthy();
    expect(cityBounds).toBeTruthy();
    expect(cityBounds!.x).toBeGreaterThan(divisionBounds!.x + divisionBounds!.width);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(assignment.getByLabel('Division')).toBeVisible();
    await expect(assignment.getByLabel('City')).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Edit League identity' }).click();
    const league = page.getByRole('dialog', { name: 'League identity', exact: true });
    await league.getByRole('checkbox', { name: 'Show caps on player portraits' }).uncheck();
    await league.getByRole('button', { name: 'Save changes' }).click();
    await expect
      .poll(
        () =>
          db.prepare("SELECT portrait_caps AS caps FROM leagues WHERE id='continental'").get()
            ?.caps,
      )
      .toBe(0);

    await page.goto(`${url}/manage/teams/${team}/players/${player}`);
    await page.getByRole('button', { name: 'Edit Player details' }).click();
    await page.getByRole('button', { name: 'Artwork', exact: true }).click();
    const editor = page.getByRole('group', { name: 'Player portrait', exact: true });
    await editor.getByRole('combobox', { name: 'Face', exact: true }).selectOption('6');
    await expect(editor.locator('[data-asset="faces/6/piece.svg"]')).toBeVisible();
    await expect(editor.locator('[data-asset^="caps/"]')).toHaveCount(0);
    await expect(editor.locator('[data-asset="jerseys/3/piece.svg"]')).toBeVisible();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect
      .poll(
        () =>
          db
            .prepare(
              "SELECT player ->> '$.portrait.recipe.face' AS face FROM club_roster WHERE id=?",
            )
            .get(player)?.face,
      )
      .toBe('6');

    await page.goto(`${url}/manage/managers`);
    await page.getByLabel('First name', { exact: true }).fill('Alex');
    await page.getByLabel('Last name', { exact: true }).fill('Park');
    await page.getByRole('button', { name: 'Create manager', exact: true }).click();
    await page.getByRole('link', { name: 'Alex Park', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Alex Park', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/manage\/managers\//);
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Alex Park');

    await page.goto(`${url}/admin`);
    const uploads = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Uploads', exact: true }) });
    await expect(
      uploads.getByRole('checkbox', { name: 'Automatically clean up unused uploads' }),
    ).not.toBeChecked();
    await expect(uploads.getByRole('progressbar', { name: 'Uploads' })).toBeVisible();
    await expect(uploads).toContainText(/\d+\.\d{2} MB \/ 100\.00 MB/);
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Club colors', exact: true }).click();
    await expect(page.getByText('Regenerated colors for 10 clubs.')).toBeVisible();
    expect(
      db.prepare('SELECT primary_color AS color FROM teams WHERE id=?').get(team)?.color,
    ).not.toBe('#5432ae');

    await page.goto(`${url}/manage/leagues/continental`);
    await page.getByRole('button', { name: 'Pause season' }).click();
    await expect(page.getByRole('button', { name: 'Resume season' })).toBeVisible();
    await page.getByRole('button', { name: 'Resume season' }).click();
    await expect(page.getByRole('button', { name: 'Pause season' })).toBeVisible();
  } finally {
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('league color, compatible creation and the site menu work together', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-compatible-browser-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 42, preset: 'full' });
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/leagues/continental`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('local compatible verification');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByRole('button', { name: 'Edit League identity' }).click();
    const identity = page.getByRole('dialog', { name: 'League identity', exact: true });
    await identity.getByLabel('League color').fill('#336699');
    await expect(identity.locator('svg.portrait-sample-mark [data-fill="ink"]')).toHaveCSS(
      'fill',
      'rgb(51, 102, 153)',
    );
    const logo =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" style="fill:#aabbcc;paint-order:stroke markers fill;font-size:66px"/></svg>';
    await identity
      .getByLabel('Upload SVG')
      .setInputFiles({ name: 'league.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(logo) });
    await expect(identity.getByLabel('League color')).toHaveValue('#336699');
    await expect(identity.locator('img.portrait-sample-mark')).toHaveAttribute(
      'src',
      /^\/api\/artwork\/[^?]+$/,
    );
    await identity.getByRole('button', { name: 'Save changes' }).click();
    await expect
      .poll(() => db.prepare("SELECT color FROM leagues WHERE id='continental'").get()?.color)
      .toBe('#336699');
    await page.getByRole('button', { name: 'New compatible league' }).click();
    await expect(page.getByRole('dialog', { name: 'Create league', exact: true })).toBeVisible();
    await expect(page.getByLabel('Template')).toHaveValue('coastal');
    await page.getByLabel('Name', { exact: true }).fill('Compatible Browser League');
    await page.getByRole('button', { name: 'Generate setup preview', exact: true }).click();
    await page.getByRole('button', { name: 'Complete setup', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Compatible Browser League', exact: true }),
    ).toBeVisible();
    const source = JSON.parse(
      String(
        db.prepare("SELECT configuration FROM league_drafts WHERE league_id='continental'").get()
          ?.configuration,
      ),
    );
    const target = JSON.parse(
      String(
        db.prepare('SELECT configuration FROM league_drafts WHERE league_id=?').get(source.partner)
          ?.configuration,
      ),
    );
    expect(target.partner).toBe('continental');
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(`${url}/sign-in`);
    await page
      .getByRole('navigation', { name: 'Site' })
      .getByRole('link', { name: 'Teams', exact: true })
      .click();
    await expect(page.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Site' })
      .getByRole('link', { name: 'Players', exact: true })
      .click();
    await expect(page.getByRole('heading', { name: 'Players', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'More' }).click();
    await expect(page.getByRole('menuitem', { name: 'Sign out' })).toHaveCount(0);
  } finally {
    await page.close();
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('interleague preview errors surface as a toast without persistent helper text', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-interleague-error-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 42, preset: 'short' });
  const app = buildApp({
    dataDirectory: directory,
    leaguePacing: { pitchMs: 60_000, slatePauseMs: 60_000 },
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/leagues/continental`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('local interleague error password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Both drafts must name each other.', { exact: false })).toHaveCount(
      0,
    );
    await page.route('**/api/manage/leagues/continental/preview*', (route) =>
      route.fulfill({
        status: 400,
        json: {
          error: 'Pair mutually opted-in full 10- and 12-club leagues on matching calendars.',
        },
      }),
    );
    const preview = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Preview calendar', exact: true }) });
    await preview.getByRole('button', { name: 'Preview calendar' }).click();
    await expect(page.getByRole('status', { name: 'Schedule error' })).toContainText(
      'Pair mutually opted-in',
    );
    await expect(preview.getByRole('alert')).toContainText('Pair mutually opted-in');
    await page.goto(`${url}/manage/world`);
    await expect(page.getByText('Origin backfill', { exact: false })).toHaveCount(0);
  } finally {
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

for (const width of [390, 1280]) {
  test(`new divisions stay in the season draft at ${width}px`, async ({ page }) => {
    const directory = mkdtempSync(join(tmpdir(), 'baseball-draft-divisions-'));
    const db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 42, preset: 'short' });
    const app = buildApp({
      dataDirectory: directory,
      leaguePacing: { pitchMs: 60_000, slatePauseMs: 60_000 },
      webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
    });
    try {
      const url = await app.listen({ port: 0, host: '127.0.0.1' });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${url}/manage/leagues/continental`);
      await page.getByLabel('Username').fill('admin');
      await page.getByLabel('Password', { exact: true }).fill('beisbol');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByLabel('New password').fill('division browser password');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await page.getByRole('button', { name: 'Edit Season draft' }).click();
      const draft = page.getByRole('dialog');
      for (const name of ['Division 3', 'Division 4']) {
        await draft.getByRole('button', { name: 'Add division', exact: true }).click();
        await draft.getByLabel('Name', { exact: true }).fill(name);
        await draft.getByRole('button', { name: 'Add division', exact: true }).click();
        await expect(draft).toHaveCount(0);
        await page.getByRole('button', { name: 'Edit Season draft' }).click();
        await expect(draft.locator('span').getByText(name, { exact: true })).toBeVisible();
      }
      await expect(draft.getByRole('button', { name: 'Add division' })).toBeDisabled();
      await draft.locator('select[name="division:north-1"]').selectOption({ label: 'Division 3' });
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PUT' && response.url().includes('/continental/draft'),
      );
      await draft.getByRole('button', { name: 'Save changes' }).click();
      expect((await saved).ok()).toBe(true);
      const config = JSON.parse(
        String(
          db.prepare("SELECT configuration FROM league_drafts WHERE league_id='continental'").get()
            ?.configuration,
        ),
      );
      expect(config.divisions[2].teams.map(({ id }: { id: string }) => id)).toContain('north-1');
      expect(
        db.prepare("SELECT count(*) AS n FROM divisions WHERE league_id='continental'").get()?.n,
      ).toBe(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    } finally {
      await app.close();
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
}
