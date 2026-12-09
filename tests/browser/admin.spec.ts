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
  db.exec('UPDATE seasons SET engine=5');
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

    const player = db.prepare('SELECT id FROM roster_players ORDER BY id LIMIT 1').get()?.id;
    db.prepare("UPDATE roster_players SET player=json_remove(player,'$.traits') WHERE id=?").run(
      player!,
    );
    await page.getByRole('button', { name: 'Regenerate all traits' }).click();
    await expect(page.getByText('Regenerated traits for 1 player.')).toBeVisible();
    expect(
      db
        .prepare(
          "SELECT player ->> '$.traits.composure' AS composure FROM roster_players WHERE id=?",
        )
        .get(player!)?.composure,
    ).toEqual(expect.any(Number));

    const legacy = db
      .prepare(
        `SELECT id,player ->> '$.secondaryPositions' AS positions FROM roster_players
      WHERE player ->> '$.position'='CF' AND json_array_length(player,'$.secondaryPositions')=1 ORDER BY id LIMIT 1`,
      )
      .get()!;
    db.prepare(
      "UPDATE roster_players SET player=json_remove(player,'$.secondaryPositions') WHERE id=?",
    ).run(legacy.id);
    const backfill = page.getByRole('button', { name: 'Backfill secondary positions' });
    await backfill.click();
    await expect(page.getByText('Added secondary positions for 1 player.')).toBeVisible();
    expect(
      db
        .prepare(
          "SELECT player ->> '$.secondaryPositions' AS positions FROM roster_players WHERE id=?",
        )
        .get(legacy.id)?.positions,
    ).toBe(legacy.positions);
    await backfill.click();
    await expect(page.getByText('Added secondary positions for 0 players.')).toBeVisible();

    const globalPlayback = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Playback settings', exact: true }) });
    const overrides = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'League playback overrides' }) });
    const pitchDelay = globalPlayback.getByLabel('League pitch delay (s)', { exact: true });
    await expect(pitchDelay).toHaveAttribute('min', '1');
    await pitchDelay.fill('50');
    await globalPlayback.getByRole('button', { name: 'Save changes' }).click();
    await expect(globalPlayback.getByText('Saved.', { exact: true })).toBeVisible();
    const playbackLeague = overrides.getByLabel('League to configure');
    const overridePitch = overrides.getByLabel('League pitch delay (s)');
    const overrideBreak = overrides.getByLabel('Break between rounds (s)');
    await playbackLeague.selectOption('continental');
    await expect(overridePitch).toHaveAttribute('placeholder', 'Global: 50');
    await overridePitch.fill('45');
    await overrideBreak.fill('19');
    await expect(playbackLeague).toBeDisabled();
    await overrides.getByRole('button', { name: 'Save changes' }).click();
    await expect(overrides.getByText('Saved.', { exact: true })).toBeVisible();
    await page.reload();
    await expect(pitchDelay).toHaveValue('50');
    await playbackLeague.selectOption('continental');
    await expect(overridePitch).toHaveValue('45');
    await expect(overrideBreak).toHaveValue('19');
    await overridePitch.clear();
    await overrides.getByRole('button', { name: 'Save changes' }).click();
    await expect(overrides.getByText('Saved.', { exact: true })).toBeVisible();
    await playbackLeague.selectOption('coastal');
    await expect(overridePitch).toHaveValue('');
    await expect(overrideBreak).toHaveValue('');
    expect(recordedEngine.get()?.engine).toBe(5);
    await page
      .getByLabel('League round')
      .selectOption({ label: 'Continental Baseball League · Round 1' });
    await page.getByRole('button', { name: 'Simulate round now' }).click();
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
    ).toBe(19_000);

    const reset = page.getByRole('button', { name: 'Reset current seasons', exact: true });
    await reset.click();
    const dialog = page.getByRole('dialog', { name: 'Reset current seasons' });
    await expect(dialog.getByRole('button', { name: 'Reset current seasons' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(reset).toBeFocused();
    await reset.click();
    await dialog.getByLabel('Type RESET to confirm').fill('RESET');
    await dialog.getByLabel('Skip the backup for this reset').check();
    await dialog.getByRole('button', { name: 'Reset current seasons' }).click();
    await expect(page.getByText('Current seasons reset. Backup skipped.')).toBeVisible();
    await expect.poll(() => recordedEngine.get()?.engine).toBe(currentSeasonEngine.engine);

    await page.getByRole('button', { name: 'Reseed leagues', exact: true }).click();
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
    db.prepare('SELECT id FROM roster_players WHERE team_id=? ORDER BY slot LIMIT 1').get(team)?.id,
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

    const identity = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Club identity', exact: true }) });
    await identity.getByLabel('Primary color').fill('#5432ae');
    await identity.getByLabel('Secondary color').fill('#2aad91');
    const mark = identity.locator('svg.portrait-sample-mark');
    await expect(mark.locator('[data-fill="ink"]')).toHaveCSS('fill', 'rgb(84, 50, 174)');
    await expect(mark.locator('[data-fill="secondary"]')).toHaveCSS('fill', 'rgb(42, 173, 145)');
    await identity
      .getByLabel('Upload SVG')
      .setInputFiles({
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
    const league = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'League identity', exact: true }) });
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
              "SELECT player ->> '$.portrait.recipe.face' AS face FROM roster_players WHERE id=?",
            )
            .get(player)?.face,
      )
      .toBe('6');

    await page.goto(`${url}/admin`);
    const uploads = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Uploads', exact: true }) });
    await expect(
      uploads.getByRole('checkbox', { name: 'Automatically clean up unused uploads' }),
    ).not.toBeChecked();
    await expect(uploads).toContainText('MB used of 100 MB');
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Regenerate club colors' }).click();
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
