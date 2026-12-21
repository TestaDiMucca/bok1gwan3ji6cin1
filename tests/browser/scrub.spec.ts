import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { generateRoster } from '#server/world/seeding/players/roster';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { hashPassword } from '#server/application/management/passwords';
import { hostTimeZone } from '#server/world/lifecycle/host-time-zone';
import { applyScrubWrite, readScrubGame } from '#server/baseball/simulation/scrub/runtime/repository';
import { slotAt } from '#server/baseball/simulation/scrub/runtime/slots';
import { createPlayback } from '#server/baseball/simulation/games/playback';

async function fixture(final = false, ordinary = true, minutesBefore = 0) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-scrub-browser-'));
  const db = openLeagueDatabase(directory);
  if (ordinary)
    initializeLeague(db, {
      seed: 81,
      preset: 'short',
      mode: 'real-time',
      openingDate: '2099-01-01',
    });
  const password = 'scrub browser password';
  db.prepare(
    "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0),('editor','editor',?,'editor',0)",
  ).run(await hashPassword(password), await hashPassword(password));
  const pool = generateRoster({ teamId: 'unsigned', seed: 19, style: 'balanced' });
  [...pool.lineup, ...pool.bench, ...pool.rotation, ...pool.bullpen].forEach((player) => {
    db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
      player.id,
      'repertoire' in player ? 'pitcher' : 'batter',
      JSON.stringify(player),
    );
    initializeReadiness(db, player.id);
  });
  const zone = hostTimeZone();
  const scheduledAt = slotAt('2026-12-08', '18:00', zone)!;
  let now = minutesBefore ? scheduledAt - minutesBefore * 60_000 : scheduledAt + 1;
  inTransaction(db, () =>
    applyScrubWrite(db, {
      kind: 'initialize',
      now: minutesBefore ? now : now - 86_400_000,
      timeZone: zone,
    }),
  );
  if (!ordinary)
    inTransaction(db, () =>
      applyScrubWrite(db, { kind: 'settings', now, revision: 0, enabled: false, time: '18:00' }),
    );
  if (final) {
    inTransaction(db, () => applyScrubWrite(db, { kind: 'claim', now }));
    const game = readScrubGame(db)!,
      playback = createPlayback(game.frozen);
    let cursor = 0;
    while (playback.snapshot().status === 'playing') {
      playback.advance();
      cursor++;
    }
    inTransaction(db, () =>
      applyScrubWrite(db, {
        kind: 'checkpoint',
        id: game.id,
        previous: 0,
        cursor,
        snapshot: playback.snapshot(),
      }),
    );
  }
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
    exhibitionPitchMs: 100,
    leaguePacing: { pitchMs: 100, slatePauseMs: 0, now: () => now },
  });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  return {
    db,
    url,
    password,
    scheduledAt,
    setNow: (at: number) => {
      now = at;
    },
    async close() {
      app.server.closeAllConnections();
      await app.close();
      db.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
async function signIn(page: Page, url: string, password: string, username = 'admin') {
  await page.goto(`${url}/manage/scrub`);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
}
test('keeps Scrub last in both league lists, runs without watchers, and exposes admin-only settings', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await expect.poll(() => readScrubGame(world.db)?.cursor ?? 0).toBeGreaterThan(0);
    await page.goto(`${world.url}/leagues`);
    await expect(
      page
        .locator('.league-directory-list > li')
        .last()
        .getByRole('link', { name: 'Scrub League', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.league-directory-list > li').last().locator('strong')).toHaveText(
      'Now playing',
    );
    await expect(
      page
        .locator('.league-directory-list > li')
        .last()
        .locator('.league-status[data-state="live"]'),
    ).toHaveText('Live');
    await page.getByRole('link', { name: 'Scrub League', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Scrub League', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Box score', exact: true })).toBeVisible();
    await expect(page.getByText(/^Next game in /)).toHaveCount(0);
    await expect(page.getByText(/^Lineups in /)).toHaveCount(0);
    await expect(page.locator('.live-matchup a[href^="/player/"]').first()).toBeVisible();
    await expect(page.getByRole('combobox', { name: /season/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Scrub settings', exact: true })).toHaveCount(0);
    const leagueTabs = page.getByRole('navigation', { name: 'League', exact: true });
    await leagueTabs.getByRole('link', { name: 'Players', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Substitutes', exact: true })).toBeVisible();
    await expect(page.locator('.scrub-participants a')).toHaveCount(25);
    const substitutes = page.locator('.scrub-spares');
    await expect(substitutes.locator('.player-card-link')).toHaveCount(7);
    await expect(substitutes.locator('.player-portrait')).toHaveCount(7);
    await expect(substitutes.locator('.player-summary-positions').first()).not.toBeEmpty();
    await expect(page.getByText(/^Next game in /)).toHaveCount(0);
    await expect(page.getByText(/^Lineups in /)).toHaveCount(0);
    const player = page.locator('.scrub-participants ol a').first();
    await player.hover();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await expect(page.getByRole('tooltip')).toContainText('Scrub Away');
    await page.mouse.move(0, 0);
    await player.focus();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Scrub Away', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Scrub Home', exact: true })).toBeVisible();
    await page.reload();
    await expect(leagueTabs.getByRole('link', { name: 'Players', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await page.screenshot({ path: join(tmpdir(), 'scrub-consistency-wide.png'), fullPage: true });
    await leagueTabs.getByRole('link', { name: 'Games', exact: true }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await signIn(page, world.url, world.password);
    await expect(page.getByRole('heading', { name: 'Scrub settings', exact: true })).toBeVisible();
    await page.getByLabel('Enabled', { exact: true }).uncheck();
    await page.getByLabel('Daily time', { exact: true }).fill('17:30');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect
      .poll(() => world.db.prepare('SELECT daily_time FROM scrub_settings').get()?.daily_time)
      .toBe('17:30');
    const cursor = readScrubGame(world.db)!.cursor;
    await expect.poll(() => readScrubGame(world.db)?.cursor ?? 0).toBeGreaterThan(cursor);
    await page.goto(`${world.url}/manage/leagues`);
    await expect(
      page
        .locator('.management-list')
        .first()
        .locator(':scope > li')
        .last()
        .getByRole('link', { name: 'Scrub League', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Scrub League', exact: true })).toHaveAttribute(
      'href',
      '/manage/scrub',
    );
    await expect(page.getByRole('link', { name: 'Scrub settings', exact: true })).toHaveCount(0);
    await page.goto(`${world.url}/leagues`);
    await expect(
      page
        .locator('.league-directory-list > li')
        .last()
        .getByRole('link', { name: 'Scrub League', exact: true }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Scrub League', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Future games disabled', { exact: true })).toBeVisible();
  } finally {
    await page.close();
    await world.close();
  }
});
test('retains the latest final box and world player links through reload, and rejects editors from settings', async ({
  page,
}) => {
  const world = await fixture(true);
  try {
    await page.goto(`${world.url}/leagues`);
    const card = page.locator('.league-directory-list > li').last();
    await expect(card.locator('strong')).toContainText('Next game in');
    await expect(card.locator('.league-status[data-state="live"]')).toHaveCount(0);
    await page.goto(`${world.url}/scrub`);
    await expect(page.getByRole('heading', { name: 'Box score', exact: true })).toBeVisible();
    await expect(page.locator('.scorecard a[href^="/player/"]').first()).toBeVisible();
    await expect(page.getByText(/^Next game in /).first()).toBeVisible();
    await expect(page.getByText(/^Lineups in /).first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Box score', exact: true })).toBeVisible();
    await signIn(page, world.url, world.password, 'editor');
    await expect(page.getByRole('alert')).toContainText(/admin/i);
    await page.goto(`${world.url}/manage/leagues`);
    await expect(page.getByRole('link', { name: 'Scrub League', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Scrub settings', exact: true })).toHaveCount(0);
  } finally {
    await page.close();
    await world.close();
  }
});

test('shows one permanent Scrub entry in an empty world even when future games are disabled', async ({
  page,
}) => {
  const world = await fixture(false, false);
  try {
    await page.goto(`${world.url}/leagues`);
    await expect(page.locator('.league-directory-list > li')).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Scrub League', exact: true })).toBeVisible();
    await signIn(page, world.url, world.password);
    await page.goto(`${world.url}/manage/leagues`);
    await expect(page.locator('.management-list').first().locator(':scope > li')).toHaveCount(1);
    await page.reload();
    await expect(page.getByRole('link', { name: 'Scrub League', exact: true })).toBeVisible();
    await page.goto(`${world.url}/worlds/default/leagues`);
    await page.getByRole('link', { name: 'Scrub League', exact: true }).click();
    await expect(page).toHaveURL(`${world.url}/worlds/default/scrub`);
    await expect(page.getByText('Future games disabled', { exact: true })).toBeVisible();
  } finally {
    await page.goto(`${world.url}/manage`);
    await expect(page.getByRole('heading', { name: 'Manage', exact: true })).toBeVisible();
    await page.close();
    await world.close();
  }
});

test('shows no scheduled games in the league directory when Scrub lacks eligible players', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.route('**/api/scrub', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, missingPlayers: 1 } });
    });
    await page.goto(`${world.url}/leagues`);
    const scrub = page
      .locator('.league-directory-list > li')
      .filter({ has: page.getByRole('link', { name: 'Scrub League', exact: true }) });
    await expect(scrub).toContainText('No games scheduled');
    await expect(scrub).not.toContainText('Next game in');
  } finally {
    await page.close();
    await world.close();
  }
});

test('counts down to preparation, shows the pool until the hour, then retains announced lineups through reload', async ({
  page,
}) => {
  const world = await fixture(false, true, 120);
  try {
    await page.goto(`${world.url}/scrub/players`);
    await expect(page.getByText('Next game in 2h 0m 0s', { exact: true })).toBeVisible();
    await expect(page.getByText('Lineups in 1h 0m 0s', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Player pool', exact: true })).toBeVisible();
    await expect(page.locator('.player-card-grid .player-card-link')).toHaveCount(25);
    await expect(page.locator('.player-card-grid .player-portrait')).toHaveCount(25);
    await expect(
      page.locator('.player-card-grid .player-summary-positions').first(),
    ).not.toBeEmpty();
    await expect(page.getByRole('heading', { name: 'Substitutes', exact: true })).toHaveCount(0);
    world.setNow(world.scheduledAt - 3_600_000);
    await expect(page.getByText('Lineups ready', { exact: true })).toBeVisible();
    await expect(page.getByText('Next game in 1h 0m 0s', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Player pool', exact: true })).toHaveCount(0);
    await expect(page.locator('.scrub-participants a')).toHaveCount(25);
    expect(readScrubGame(world.db)).toBeUndefined();
    const plan = world.db.prepare('SELECT assignments FROM scrub_lineup_plan').get()?.assignments;
    await page.reload();
    await expect(page.getByText('Lineups ready', { exact: true })).toBeVisible();
    expect(world.db.prepare('SELECT assignments FROM scrub_lineup_plan').get()?.assignments).toBe(
      plan,
    );
  } finally {
    await page.close();
    await world.close();
  }
});
test('prepares during a time save inside the hour and returns to the pool when the new time is outside it', async ({
  page,
}) => {
  const world = await fixture(false, true, 120);
  try {
    await signIn(page, world.url, world.password);
    await expect(page.getByRole('heading', { name: 'Scrub settings', exact: true })).toBeVisible();
    await page.getByLabel('Daily time', { exact: true }).fill('16:30');
    const save = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && response.url().endsWith('/api/manage/scrub'),
    );
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    expect((await save).ok()).toBe(true);
    expect(world.db.prepare('SELECT scheduled_at FROM scrub_lineup_plan').get()?.scheduled_at).toBe(
      world.scheduledAt - 90 * 60_000,
    );
    await page.goto(`${world.url}/scrub/players`);
    await expect(page.getByText('Next game in 0h 30m 0s', { exact: true })).toBeVisible();
    await expect(page.getByText('Lineups ready', { exact: true })).toBeVisible();
    expect(readScrubGame(world.db)).toBeUndefined();
    await page.goto(`${world.url}/manage/scrub`);
    await page.getByLabel('Daily time', { exact: true }).fill('20:00');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect
      .poll(() => world.db.prepare('SELECT daily_time FROM scrub_settings').get()?.daily_time)
      .toBe('20:00');
    await page.goto(`${world.url}/scrub/players`);
    await expect(page.getByText('Next game in 4h 0m 0s', { exact: true })).toBeVisible();
    await expect(page.getByText('Lineups in 3h 0m 0s', { exact: true })).toBeVisible();
    await expect(page.locator('.player-card-grid .player-card-link')).toHaveCount(25);
  } finally {
    await page.close();
    await world.close();
  }
});

test('shows the number of missing eligible players and clears it when the pool is sufficient', async ({
  page,
}) => {
  const world = await fixture(false, true, 120);
  try {
    const players = world.db
      .prepare("SELECT id FROM players WHERE id LIKE 'unsigned-%' ORDER BY id")
      .all();
    const retire = world.db.prepare('UPDATE players SET retired=? WHERE id=?');
    for (const player of players.slice(0, 8)) retire.run(1, player.id);
    await page.goto(`${world.url}/scrub`);
    await expect(page.getByRole('status')).toHaveText(
      '1 more eligible player needed to start a game.',
    );
    retire.run(1, players[8].id);
    await expect(page.getByRole('status')).toHaveText(
      '2 more eligible players needed to start a game.',
    );
    for (const player of players.slice(0, 2)) retire.run(0, player.id);
    await expect(page.getByText(/more eligible players? needed to start a game/)).toHaveCount(0);
  } finally {
    await page.close();
    await world.close();
  }
});

test('Scrub settings expose a persistent optional pace override and omit the extra public link', async ({
  page,
}) => {
  const world = await fixture(false, true, 30);
  try {
    await signIn(page, world.url, world.password);
    await expect(page.getByRole('link', { name: 'View scrub', exact: true })).toHaveCount(0);
    const delay = page.getByLabel('League pitch delay (s)', { exact: true });
    await expect(delay).toHaveValue('');
    await delay.fill('7');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect
      .poll(() => world.db.prepare('SELECT pitch_ms FROM scrub_settings').get()?.pitch_ms)
      .toBe(7000);
    await page.reload();
    await expect(delay).toHaveValue('7');
    await delay.fill('');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect
      .poll(() => world.db.prepare('SELECT pitch_ms FROM scrub_settings').get()?.pitch_ms)
      .toBeNull();
    await expect(delay).toHaveValue('');
    await expect(delay).toHaveAttribute('placeholder', /Global:/);
  } finally {
    await world.close();
  }
});
