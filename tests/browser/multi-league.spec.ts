import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  LeagueDirectoryEntry,
  LeagueOverview,
  LeagueScheduleWindow,
} from '#models/league/league';
import { buildApp } from '#server/app';
import { initializeInterleague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('directory switches context and keeps cross-league links and team-local times', async ({
  page,
  request,
}) => {
  const continental = (await (await request.get('/api/league')).json()) as LeagueOverview;
  const away = { ...continental.divisions[0].teams[0], leagueId: continental.id };
  const home = {
    id: 'coastal-host',
    leagueId: 'coastal',
    timeZone: 'America/Los_Angeles',
    abbreviation: 'CSH',
    name: 'Coastal Hosts',
    location: 'Coast City',
  };
  const game = {
    id: 'multi-league-game',
    slate: 1,
    phase: 'regular',
    scheduledAt: Date.UTC(2026, 2, 10, 20),
    homeTimeZone: home.timeZone,
    interleague: true,
    away,
    home,
  } as const;
  const slate = { number: 1, totalSlates: 1, games: [game], status: 'scheduled' } as const;
  const coastal = {
    ...continental,
    id: 'coastal',
    name: 'Coastal Baseball League',
    accent: 'coast',
    upcoming: slate,
    divisions: [{ id: 'coastal-shore', name: 'Shore', teams: [home] }],
    season: { ...continental.season, mode: 'real-time' },
  } satisfies LeagueOverview;
  const leagues: LeagueDirectoryEntry[] = [continental, coastal].map(
    ({ id, accent, classification, name, divisions, season }) => ({
      id,
      name,
      accent,
      classification,
      clubCount: divisions.flatMap(({ teams }) => teams).length,
      currentSlate: season.progress?.slate ?? 1,
      seasonCount: season.number,
      season,
    }),
  );
  const window: LeagueScheduleWindow = {
    number: 1,
    totalPages: 1,
    totalSlates: 1,
    slates: [slate],
    view: 'current',
  };
  await page.route('**/api/leagues', (route) => route.fulfill({ json: leagues }));
  await page.route('**/api/leagues/coastal', (route) => route.fulfill({ json: coastal }));
  await page.route('**/api/leagues/coastal/schedule?*', (route) => route.fulfill({ json: window }));
  await page.route('**/api/leagues/coastal/games/multi-league-game*', (route) =>
    route.fulfill({ json: { snapshot: null, cursor: 0, events: [], phase: 'regular' } }),
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/leagues');
  await expect(page.getByRole('heading', { name: 'Leagues', exact: true })).toBeVisible();
  await page.getByRole('link', { name: coastal.name }).click();
  await expect(page).toHaveURL('/leagues/coastal');
  await expect(page.getByRole('heading', { name: coastal.name })).toBeVisible();
  await expect(page.getByText(/Real-time season/)).toBeVisible();
  await page.getByRole('link', { name: 'Schedule', exact: true }).click();
  await expect(page).toHaveURL('/leagues/coastal/schedule');
  const card = page.getByRole('region', { name: 'Game day 1 of 1' });
  await expect(card.getByText('Interleague', { exact: true })).toBeVisible();
  await expect(card.locator('.interleague-mark')).toHaveCount(2);
  await expect(card.locator('.interleague-mark').first()).toBeVisible();
  await expect(card.locator('.interleague-mark').nth(1)).toBeVisible();
  await expect(card.locator('time')).toHaveAttribute('datetime', '2026-03-10T20:00:00.000Z');
  await expect(card.locator('time')).toContainText('1:00 PM PDT');
  await expect(card.getByRole('link', { name: away.name, exact: true })).toHaveAttribute(
    'href',
    `/teams/${away.id}`,
  );
  await expect(card.getByRole('link', { name: home.name, exact: true })).toHaveAttribute(
    'href',
    `/teams/${home.id}`,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await card.getByRole('link', { name: /^Scheduled · / }).click();
  await expect(page).toHaveURL('/leagues/coastal/games/multi-league-game');
  await expect(page.getByText('Waiting for first pitch.')).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Schedule' }),
  ).toHaveAttribute('href', '/leagues/coastal/schedule');
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: coastal.name, exact: true })
    .click();
  const switcher = page.getByRole('button', { name: 'Switch league' });
  const heading = page.locator('.league-context-heading');
  const before = await heading.boundingBox();
  await switcher.focus();
  await switcher.press('Enter');
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  expect(await heading.boundingBox()).toEqual(before);
  await expect(menu.getByRole('menuitem', { name: coastal.name })).toHaveAttribute(
    'aria-current',
    'location',
  );
  await page.keyboard.press('Escape');
  await expect(switcher).toBeFocused();
  await switcher.press('Enter');
  await menu.getByRole('menuitem', { name: continental.name }).click();
  await expect(page).toHaveURL(`/leagues/${continental.id}`);
  await expect(page.getByRole('heading', { name: continental.name })).toBeVisible();
});

test('both real league schedules open the same scheduled interleague fixture', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-browser-paired-'));
  const database = openLeagueDatabase(directory);
  initializeInterleague(database, { seed: 2000, preset: 'full' });
  const fixture = database
    .prepare(
      `SELECT g.id,g.slate,g.home_team_id AS homeId,s.league_id AS leagueId
    FROM scheduled_games g JOIN seasons s ON s.id=g.season_id
    WHERE g.away_season_id IS NOT NULL ORDER BY g.slate,g.id LIMIT 1`,
    )
    .get()!;
  database.close();
  const app = buildApp({
    dataDirectory: directory,
    leaguePacing: { pitchMs: 0, slatePauseMs: 0 },
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    const titles: string[] = [];
    for (const league of ['continental', 'coastal']) {
      const gamePath = `/leagues/${league}/games/${fixture.id}`;
      await page.goto(`${url}/leagues/${league}/schedule?slate=${fixture.slate}`);
      await page.locator(`a.slate-card-header[href="${gamePath}"]`).click();
      await expect(page).toHaveURL(`${url}${gamePath}`);
      await expect(page.getByText('Waiting for first pitch.')).toBeVisible();
      titles.push(await page.getByRole('heading', { level: 1 }).innerText());
      await expect(
        page
          .getByRole('navigation', { name: 'Breadcrumb' })
          .getByRole('link', { name: 'Schedule' }),
      ).toHaveAttribute('href', `/leagues/${league}/schedule?season=1`);
    }
    expect(titles[1]).toBe(titles[0]);
    await page.goto(
      `${url}/leagues/${fixture.leagueId}/schedule?slate=${fixture.slate}&team=${fixture.homeId}`,
    );
    await expect(page.locator('.interleague-mark').first()).toBeVisible();
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
