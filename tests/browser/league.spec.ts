import { expect, test } from '@playwright/test';
import type { ExhibitionUpdate } from '#models/exhibition';
import type { LeagueSlate, LeagueTeamDetail } from '#models/league/league';

test('constant schedule lists nearby rounds inline and preserves the team filter', async ({
  page,
}) => {
  await page.route('**/schedule/list**', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const game = data.slates[0].games[0];
    await route.fulfill({
      response,
      json: {
        currentSlate: 4,
        slates: [2, 3, 4, 5, 6].map((number) => ({
          number,
          totalSlates: 6,
          games: [
            {
              ...game,
              id: `${game.id}-${number}`,
              slate: number,
              ...(number === 2 && {
                status: {
                  state: 'final',
                  away: { runs: 5, hits: 8, errors: 1 },
                  home: { runs: 2, hits: 6, errors: 0 },
                },
              }),
              ...(number === 3 && {
                status: {
                  state: 'final',
                  away: { runs: 2, hits: 6, errors: 0 },
                  home: { runs: 5, hits: 8, errors: 1 },
                },
                pitcherDecisions: { winner: 'Test Pitcher' },
              }),
              ...(number === 4 && {
                status: {
                  state: 'live',
                  inning: 4,
                  batting: 'away',
                  away: { runs: 3, hits: 4, errors: 0 },
                  home: { runs: 1, hits: 2, errors: 0 },
                },
              }),
              ...(number === 5 && {
                status: {
                  state: 'final',
                  away: { runs: 2, hits: 6, errors: 0 },
                  home: { runs: 2, hits: 6, errors: 0 },
                },
              }),
              ...(number === 6 && { status: undefined }),
            },
          ],
        })),
      },
    });
  });
  await page.goto('/league/schedule?team=north-1');
  const layout = page.getByRole('radiogroup', { name: 'Schedule layout' });
  await expect(layout.getByRole('radio', { name: 'Gameday' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await layout.getByRole('radio', { name: 'List' }).click();
  await expect(page).toHaveURL(/layout=list/);
  await expect(page).toHaveURL(/team=north-1/);
  const list = page.locator('.schedule-list');
  await expect(list.locator('.schedule-list-slate')).toHaveCount(5);
  await expect(list.locator('[data-current=true]')).toContainText('Round 4 of 6 · Current');
  await expect(list.locator('.schedule-list-game')).toHaveCount(5);
  await expect(list.locator('.schedule-list-game').nth(1)).toContainText('Final · 2–5');
  await expect(list.locator('.schedule-list-game').nth(1)).not.toContainText('6–8');
  await expect(list.locator('.schedule-list-game').nth(1)).not.toContainText('0–1');
  await expect(list.locator('.schedule-list-game').nth(1)).toContainText('Test Pitcher');
  const games = list.locator('.schedule-list-game');
  await expect(games.nth(0).locator('.schedule-list-matchup > strong')).toHaveCount(1);
  await expect(games.nth(0).locator('.schedule-list-matchup > strong')).toHaveText(
    await games.nth(0).locator('.schedule-list-matchup a').first().innerText(),
  );
  await expect(games.nth(1).locator('.schedule-list-matchup > strong')).toHaveCount(1);
  await expect(games.nth(1).locator('.schedule-list-matchup > strong')).toHaveText(
    await games.nth(1).locator('.schedule-list-matchup a').last().innerText(),
  );
  for (const index of [2, 3, 4])
    await expect(games.nth(index).locator('.schedule-list-matchup > strong')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Past', exact: true })).toBeDisabled();
  await expect(page.getByRole('tab', { name: 'Upcoming', exact: true })).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await layout.getByRole('radio', { name: 'List' }).press('ArrowLeft');
  await expect(layout.getByRole('radio', { name: 'Gameday' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page).toHaveURL(/team=north-1/);
  await expect(page.getByRole('tab', { name: 'Past', exact: true })).toBeEnabled();
});

test('dated leagues retain the calendar layout toggle', async ({ page }) => {
  await page.route('**/api/league', async (route) => {
    const response = await route.fetch();
    const league = await response.json();
    await route.fulfill({
      response,
      json: { ...league, season: { ...league.season, mode: 'monthly' } },
    });
  });
  await page.goto('/league/schedule');
  const layout = page.getByRole('radiogroup', { name: 'Schedule layout' });
  await expect(layout.getByRole('radio', { name: 'Calendar' })).toBeVisible();
  await layout.getByRole('radio', { name: 'Calendar' }).click();
  await expect(page).toHaveURL(/layout=calendar/);
  await expect(page.getByRole('tab', { name: 'Past', exact: true })).toBeDisabled();
  await expect(page.locator('.schedule-calendar')).toBeVisible();
});

test('the league home links to a deep roster page shared by spectators', async ({
  page,
  context,
}) => {
  await page.goto('/league');
  await expect(page.getByRole('heading', { name: 'Continental Baseball League' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^1: .+ Series$/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Schedule', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: /Upcoming round/i })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'League', exact: true })
    .getByRole('link', { name: 'Teams', exact: true })
    .click();
  const teamsBreadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(teamsBreadcrumb.locator('a')).toHaveCount(0);
  await expect(teamsBreadcrumb.getByText('Teams', { exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(
    await teamsBreadcrumb.evaluate((node) =>
      node.closest('header')?.nextElementSibling?.classList.contains('league-nav'),
    ),
  ).toBe(true);
  await page
    .getByRole('navigation', { name: 'League', exact: true })
    .getByRole('link', { name: 'Overview', exact: true })
    .click();
  await page.getByRole('link', { name: 'North', exact: true }).click();
  await expect(page).toHaveURL('/league/teams#north');
  const firstTeam = page.locator('#north').getByRole('link').first();
  const teamName = (await firstTeam.innerText()).replace(/\s+\d+–\d+$/, '');
  await expect(firstTeam.locator('.league-record')).toHaveText(/^\d+–\d+$/);
  await firstTeam.click();
  const teamHeading = page.locator('h2.management-club-name');
  await expect(teamHeading).toContainText(teamName);
  await expect(teamHeading.locator('.league-record')).toHaveText(/^\d+–\d+$/);
  await expect(page.getByRole('region', { name: 'Batting order' }).locator('tbody tr')).toHaveCount(
    9,
  );
  await expect(
    page.getByRole('region', { name: 'Starting rotation' }).locator('tbody tr'),
  ).toHaveCount(5);
  await expect(page.getByRole('region', { name: 'Bench' }).locator('tbody tr')).toHaveCount(4);
  await expect(page.getByRole('region', { name: 'Bullpen' }).locator('tbody tr')).toHaveCount(7);
  await expect(page.getByRole('region', { name: 'Next five games' }).locator('li')).toHaveCount(5);
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Teams' }),
  ).toBeVisible();
  expect(
    await page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .evaluate((node) =>
        node.closest('header')?.nextElementSibling?.classList.contains('league-nav'),
      ),
  ).toBe(true);

  const spectator = await context.newPage();
  await spectator.setViewportSize({ width: 390, height: 844 });
  await spectator.goto(page.url());
  await expect(spectator.locator('h2.management-club-name')).toContainText(teamName);
  const siteNavigation = spectator.getByRole('navigation', { name: 'Site' });
  await siteNavigation.getByRole('button', { name: 'More' }).click();
  await expect(spectator.getByRole('menuitem', { name: 'Exhibition' })).toBeVisible();
  expect(await spectator.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390,
  );
});

test('league home shows previous games and companion leagues before the rules', async ({
  page,
}) => {
  let includePrevious = true;
  await page.route('**/api/league', async (route) => {
    const response = await route.fetch();
    const league = await response.json();
    await route.fulfill({
      response,
      json: {
        ...league,
        previous: includePrevious ? { ...league.upcoming, number: 1 } : undefined,
        upcoming: { ...league.upcoming, number: 2 },
        season: {
          ...league.season,
          interleagueCompanions: includePrevious
            ? [{ id: 'coastal', name: 'Coastal Baseball League' }]
            : undefined,
        },
      },
    });
  });
  await page.goto('/league');

  const previous = page.locator('#league-previous-title');
  const upcoming = page.locator('#league-upcoming-title');
  const divisions = page.locator('#league-divisions-title');
  const rules = page.locator('#league-rules-title');
  await expect(previous).toBeVisible();
  await expect(page.getByRole('link', { name: 'Coastal Baseball League' })).toBeVisible();
  expect((await previous.boundingBox())!.y).toBeLessThan((await upcoming.boundingBox())!.y);
  expect((await divisions.boundingBox())!.y).toBeLessThan((await rules.boundingBox())!.y);

  includePrevious = false;
  await page.reload();
  await expect(previous).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Coastal Baseball League' })).toHaveCount(0);
});

test('team roster movement arrows show their description after the tooltip delay', async ({
  page,
}) => {
  await page.route('**/api/**/teams/north-1*', async (route) => {
    const response = await route.fetch();
    const detail = await response.json();
    detail.lineup[0].temporaryEvents = [
      {
        eventType: 'roster-move',
        metadata: {
          direction: 'up',
          fromSection: 'bench',
          toSection: 'lineup',
          move: 'lineupPromotion',
        },
        createdAt: Date.now(),
        expiresAt: Date.now() + 86_400_000,
      },
    ];
    await route.fulfill({ response, json: detail });
  });
  await page.goto('/league/teams/north-1');

  const movement = page.locator('.league-roster-move-up').first();
  await expect(movement).toHaveAttribute('aria-label', 'Promoted to lineup');
  await movement.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Promoted to lineup');
});

test('Scrub uses the same card height as the other leagues', async ({ page }) => {
  await page.goto('/leagues');
  const cards = page.locator('.league-directory-list > .league-directory-card');
  const scrub = cards.filter({ has: page.locator('a[href="/scrub"]') });
  const league = cards.filter({ hasNot: page.locator('a[href="/scrub"]') }).first();
  await expect(scrub).toBeVisible();
  await expect(league).toBeVisible();
  expect((await scrub.boundingBox())!.height).toBeCloseTo((await league.boundingBox())!.height, 0);
});

test('opening dates show when play has started', async ({ page }) => {
  let state: 'scheduled' | 'live' = 'scheduled';
  await page.route('**/api/league', async (route) => {
    const response = await route.fetch();
    const league = await response.json();
    await route.fulfill({
      response,
      json: {
        ...league,
        season: {
          ...league.season,
          openingDate: '2026-07-12',
          progress: { ...league.season.progress, state },
        },
      },
    });
  });
  await page.goto('/league');
  await expect(page.getByText('Opens 2026-07-12', { exact: true })).toBeVisible();
  state = 'live';
  await page.reload();
  await expect(page.getByText('Playing - Opened 2026-07-12', { exact: true })).toBeVisible();
});

test('team rosters show current season batting and pitching lines', async ({ page }) => {
  await page.goto('/league/teams/north-1');
  await expect(
    page.getByRole('region', { name: 'Batting order' }).locator('.league-roster-stats').first(),
  ).toHaveText(/^AB \d+ · AVG (?:–|\.\d{3}) · OPS (?:–|\.\d{3})$/);
  await expect(
    page.getByRole('region', { name: 'Starting rotation' }).locator('.league-roster-stats').first(),
  ).toHaveText(/^IP \d+\.\d · ERA (?:–|\.\d{3}) · WHIP (?:–|\.\d{3})$/);
});

test('team venue links the city and roster positions collapse the outfield', async ({
  page,
  request,
}) => {
  const detail = (await (
    await request.get('/api/league/teams/north-1')
  ).json()) as LeagueTeamDetail;
  const firstBatter = detail.lineup[0];
  if (!firstBatter || !detail.team.cityId) throw new Error('Expected a seeded team and roster.');

  await page.route('**/api/leagues/*/teams/north-1*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...detail,
        lineup: [
          {
            ...firstBatter,
            position: 'RF',
            secondaryPositions: ['LF', 'CF'],
          },
          ...detail.lineup.slice(1),
        ],
      },
    });
  });
  await page.goto('/league/teams/north-1');

  const venue = page.locator('.layout-header p').filter({ hasText: detail.park });
  await expect(venue).toHaveCount(1);
  await expect(venue.locator('.portrait-sample-mark')).toHaveCount(1);
  await expect(venue).toContainText(`${detail.team.location} · ${detail.park}`);
  await expect(venue.getByRole('link')).toHaveText(detail.team.location);
  await expect(venue.getByRole('link')).toHaveAttribute(
    'href',
    `/cities/${encodeURIComponent(detail.team.cityId)}`,
  );
  await expect(page.getByRole('link', { name: detail.team.location, exact: true })).toHaveCount(1);
  const heading = page.locator('.team-heading-row');
  const headingBox = (await heading.boundingBox())!;
  const venueBox = (await venue.boundingBox())!;
  expect(Math.abs(headingBox.x + headingBox.width - venueBox.x - venueBox.width)).toBeLessThan(1);
  const panels = page.locator('.league-roster-grid > .league-roster');
  const boxes = await Promise.all([0, 1, 2, 3].map((index) => panels.nth(index).boundingBox()));
  expect(boxes[0]!.y).toBeCloseTo(boxes[1]!.y);
  expect(boxes[0]!.height).toBeCloseTo(boxes[1]!.height);
  expect(boxes[2]!.y).toBeCloseTo(boxes[3]!.y);
  expect(boxes[2]!.height).toBeCloseTo(boxes[3]!.height);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(venue).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await expect(
    page
      .getByRole('region', { name: 'Primary lineup' })
      .locator('tbody tr')
      .first()
      .locator('td')
      .first(),
  ).toHaveText('OF');
});

test('the schedule opens a specific slate and links to its teams', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/league/schedule?slate=2');
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByText('Schedule', { exact: true }),
  ).toBeVisible();
  const scheduleContent = page.locator('.league-sections').last();
  const slateJump = scheduleContent.locator('.slate-jump');
  await expect(slateJump).toBeVisible();
  expect(
    await scheduleContent.evaluate((element) =>
      element.lastElementChild?.classList.contains('slate-jump'),
    ),
  ).toBe(true);
  const slate = (await (await request.get('/api/league/schedule?slate=2')).json()) as LeagueSlate;
  const slateRegion = page.getByRole('region', { name: 'Round 2 of 6' });
  const scheduleTabs = page.getByRole('tablist', { name: 'Schedule' });
  const upcoming = scheduleTabs.getByRole('tab', { name: 'Upcoming' });
  const current = scheduleTabs.getByRole('tab', { name: 'Current' });
  const past = scheduleTabs.getByRole('tab', { name: 'Past' });
  await expect(upcoming).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Round 1 of 6' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Round 3 of 6' })).toBeVisible();
  for (const { away, home } of slate.games) {
    await expect(slateRegion.locator(`a[href^="/teams/${away.id}"]`)).toBeVisible();
    await expect(slateRegion.locator(`a[href^="/teams/${home.id}"]`)).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole('link', { name: /Next page/i }).click();
  await expect(page).toHaveURL('/league/schedule?view=upcoming&page=2');
  await expect(page.getByRole('link', { name: /Previous page/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /Next page/i })).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL('/league/schedule?view=upcoming&page=2');
  await expect(page.getByRole('link', { name: /Previous page/i })).toBeVisible();

  const jump = page.getByRole('spinbutton', { name: 'Go to round' });
  await jump.fill('3.0');
  await jump.press('Enter');
  await expect(page).toHaveURL('/league/schedule?slate=3.0');
  await expect(page.getByRole('heading', { name: 'Round 3 of 6' })).toBeVisible();
  await upcoming.press('ArrowLeft');
  await expect(current).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Round 1 of 6' })).toBeVisible();
  await past.click();
  await expect(page.getByText('No completed games yet.')).toBeVisible();
});

test('home arranges activity panels and links to the league directory', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route('**/api/leagues', (route) => route.fulfill({ json: [] }));
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Scores' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The Baseball - 扑棍二千' })).toHaveCount(0);
  const headlines = page.getByRole('region', { name: 'Headlines' });
  const streaks = page.getByRole('region', { name: 'Active streaks' });
  await expect(headlines).toBeVisible();
  await expect(streaks).toBeVisible();
  const wideHeadlines = await headlines.boundingBox();
  const wideStreaks = await streaks.boundingBox();
  expect(wideStreaks?.y).toBe(wideHeadlines?.y);
  expect(wideStreaks!.x).toBeGreaterThan(wideHeadlines!.x);
  await page.setViewportSize({ width: 390, height: 844 });
  const narrowHeadlines = await headlines.boundingBox();
  const narrowStreaks = await streaks.boundingBox();
  expect(narrowStreaks!.y).toBeGreaterThan(narrowHeadlines!.y);
  await page.getByRole('link', { name: 'Leagues', exact: true }).click();
  await expect(page).toHaveURL('/leagues');
  await expect(page.getByRole('heading', { name: 'Leagues', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Exhibition', exact: true })).toBeVisible();
});

test('a live schedule score links to the game viewer and its final box score', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/league/schedule');
  const first = page.getByRole('region', { name: 'Round 1 of 6' });
  const activeGame = first.getByRole('link', { name: /^Live · (TOP|BOT) \d+ · / }).first();
  await expect(activeGame).toBeVisible();
  await expect(
    first.locator('.league-panel-heading .league-status[data-state="live"]'),
  ).toHaveCount(0);
  const href = await activeGame.getAttribute('href');
  const headerLink = page.locator(`a[href="${href}"]`);
  const live = first.locator(`a[href="${href}"]`);
  const card = first.locator('.slate-matchup').filter({ has: headerLink });
  await expect(card.locator('.slate-card-header [data-state=live]')).toBeVisible();
  const situation = card.getByRole('group', { name: 'Live game situation' });
  await expect(situation).toBeVisible();
  await expect(situation.locator('dd')).toHaveCount(2);
  await expect(card.locator('.slate-header-situation .slate-live-outs')).toBeVisible();
  await expect(situation.locator('[title="Earned run average"]')).toContainText(
    /\((–|[0-9]+\.[0-9]{2})\)/,
  );
  await expect(situation.locator('[title="Batting average"]')).toContainText(
    /\((–|[0-9]?\.[0-9]{3})\)/,
  );
  const diamond = (await situation.locator('.slate-live-bases').boundingBox())!;
  const players = (await situation.locator('.slate-live-players').boundingBox())!;
  expect(Math.abs(diamond.y + diamond.height / 2 - (players.y + players.height / 2))).toBeLessThan(
    1,
  );
  await expect(card.getByText('Innings', { exact: true })).toHaveCount(0);
  const line = card.getByRole('table', { name: 'Line score' });
  const compact = card.locator('.slate-card-score');
  const nextCard = first.locator('.slate-matchup').nth(1);
  const originalTop = await nextCard.evaluate(
    (element) => element.getBoundingClientRect().top + window.scrollY,
  );
  await expect(line).toBeHidden();
  await expect(compact.locator('.league-record').first()).toHaveText(/^\d+–\d+$/);
  await card.hover();
  await expect(line.getByRole('columnheader', { name: '9', exact: true })).toBeVisible();
  await expect(compact).toHaveCount(0);
  expect(
    await nextCard.evaluate((element) => element.getBoundingClientRect().top + window.scrollY),
  ).toBe(originalTop);
  await page
    .getByRole('navigation', { name: 'League', exact: true })
    .getByRole('link', { name: 'Schedule', exact: true })
    .hover();
  await expect(line).toBeHidden();
  const innings = card.getByRole('button', { name: 'Innings' });
  await innings.press('Enter');
  await expect(line).toBeVisible();
  await innings.press('Escape');
  await expect(line).toBeHidden();
  const header = (await live.boundingBox())!;
  await live.click({ position: { x: header.width / 2, y: header.height / 2 } });
  await expect(page.getByRole('region', { name: 'Live score', exact: true })).toBeVisible({
    timeout: 15000,
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.locator('.live-matchup .player-portrait').first()).toBeVisible();
  const scorebug = page.locator('.scorebug');
  const scoreState = scorebug.locator('.scorebug-state');
  await expect(scorebug).toHaveCSS('background-color', 'rgb(20, 42, 35)');
  await expect(scoreState).toHaveCSS('background-color', 'rgb(32, 59, 50)');
  const frame = (await scorebug.boundingBox())!;
  const rows = (await scorebug.locator('.scorebug-teams').boundingBox())!;
  expect(rows.y - frame.y).toBeGreaterThan(0);
  expect(rows.y - frame.y).toBeCloseTo(frame.y + frame.height - rows.y - rows.height);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText('League rules')).toHaveCount(0);
  await expect(page.getByLabel('Latest pitch')).toContainText('mph');
  await expect(page.getByText('Starting lineups', { exact: true })).toHaveCount(0);
  const bench = page.getByRole('table', { name: /^Available bench ·/ });
  const bullpen = page.getByRole('table', { name: /^Available bullpen ·/ });
  await expect(bench).toBeVisible();
  await expect(bullpen).toBeVisible();
  await expect(bench.getByRole('columnheader', { name: 'AVG' })).toBeVisible();
  await expect(bullpen.getByRole('columnheader', { name: 'ERA' })).toBeVisible();
  await expect(
    page.getByText('Substitute statistics are for the season through this game.'),
  ).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('.game-controls').getByRole('status')).toHaveText('Final', {
    timeout: 25_000,
  });
  await expect(page.getByRole('table', { name: /^Available bench ·/ })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Line score' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.game-controls').getByRole('status')).toHaveText('Final');
  await page.goto('/league/schedule?slate=1');
  const completedCard = page
    .getByRole('region', { name: 'Round 1 of 6' })
    .locator('.slate-matchup')
    .filter({ has: page.getByRole('link', { name: /^Final · / }) })
    .first();
  await completedCard.hover();
  await expect(completedCard.getByRole('table', { name: 'Line score' })).toBeVisible();

  let archivedAtBats = '';
  let unavailableBatterId = '';
  await page.route(`**/api${href}*`, async (route) => {
    const response = await route.fetch();
    const update = (await response.json()) as ExhibitionUpdate;
    const snapshot = update.snapshot;
    if (snapshot.status !== 'final')
      throw new Error('Expected a completed game for the archive view');
    const side = snapshot.position.batting;
    const [firstBatter, secondBatter] = snapshot.result[side].batting;
    archivedAtBats = String(firstBatter.atBats);
    unavailableBatterId = encodeURIComponent(secondBatter.playerId);
    const player = snapshot.seasonBox?.[firstBatter.playerId];
    if (!player?.batting) throw new Error('Expected season batting for the first batter');
    await route.fulfill({
      response,
      json: {
        ...update,
        events: [],
        historyAvailable: false,
        snapshot: {
          ...snapshot,
          seasonBox: {
            ...snapshot.seasonBox,
            [secondBatter.playerId]: { batting: null, pitching: null },
            [firstBatter.playerId]: {
              ...player,
              batting: { ...player.batting, atBats: 100, hits: 32 },
            },
          },
          latest: null,
          lastBallInPlay: null,
          atBat: { ...snapshot.atBat, pitches: [] },
          result: { ...snapshot.result, plays: [] },
        },
      },
    });
  });
  await page.goto(href!);
  await expect(page.getByText(/Detailed play history has expired/)).toBeVisible();
  await expect(page.getByRole('table', { name: 'Line score' })).toBeVisible();
  await expect(page.getByText('Starting lineups', { exact: true })).toHaveCount(0);
  const pitchers = page.getByRole('table', { name: /^Pitching ·/ });
  await expect(pitchers.getByRole('columnheader', { name: /^(W|L|SV|HLD)$/ })).toHaveCount(0);
  await expect(
    page.getByText('AVG, OPS, and ERA are for the regular season through this game.'),
  ).toHaveCount(0);
  const batting = page.getByRole('table', { name: /^Batting ·/ });
  await expect(batting.getByRole('columnheader', { name: 'OBP', exact: true })).toHaveCount(0);
  const firstBatter = batting.locator('tbody tr').first().getByRole('cell');
  await expect(firstBatter.first()).toHaveText(archivedAtBats);
  await expect(firstBatter.nth(6)).toHaveText('.320');
  const profile = page.locator(
    `a[href$="/player/${unavailableBatterId}"], a[href*="/player/${unavailableBatterId}?"]`,
  );
  const unavailableBatter = batting.locator('tbody tr').filter({ has: profile });
  await expect(
    unavailableBatter.getByRole('cell').nth(6).getByTitle('Statistic unavailable'),
  ).toBeVisible();
  await expect(batting.getByRole('rowheader', { name: 'Totals', exact: true })).toBeVisible();
  const player = pitchers.getByRole('link').first();
  const playerHref = await player.getAttribute('href');
  await player.click();
  await expect(page).toHaveURL(new RegExp(`${playerHref}$`));
  await expect(page.getByRole('heading', { name: 'Pitching', exact: true })).toBeVisible();
  const pitchingStats = page.getByRole('table', { name: 'Pitching', exact: true });
  await expect(pitchingStats.getByRole('rowheader', { name: /^1: .+ Series$/ })).toBeVisible();
  await expect(pitchingStats.locator('tbody a').first()).toHaveText(/^[A-Z0-9]{2,4}$/);
});

test('league rules, standings, leaders, player pages, and club schedules are reachable', async ({
  page,
}) => {
  await page.goto('/league');
  const rules = page.getByRole('region', { name: 'League rules' });
  await expect(rules).toContainText('Postseason');
  await expect(rules.getByRole('listitem')).toHaveCount(4);
  await expect(rules.getByRole('listitem').last()).toHaveText('Blowout margin: 8 runs');
  await page.getByRole('link', { name: 'Standings' }).click();
  const table = page.getByRole('table', { name: 'North', exact: true });
  await expect(table.locator('tbody tr')).toHaveCount(5);
  await expect(table.getByRole('columnheader', { name: 'GB', exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'RDIFF', exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: /^(RF|RA)$/ })).toHaveCount(0);
  await expect(page.locator('.run-differential[data-sign="positive"]').first()).toHaveCSS(
    'color',
    'rgb(36, 100, 61)',
    { timeout: 20000 },
  );
  await expect(page.locator('.run-differential[data-sign="negative"]').first()).toHaveCSS(
    'color',
    'rgb(160, 50, 61)',
  );
  await table.getByRole('link').first().click();
  const batter = page.getByRole('table', { name: 'Primary lineup' }).getByRole('link').first();
  const player = await batter.innerText();
  await batter.click();
  await expect(page.getByRole('heading', { name: player, exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Batting' })).toBeVisible();
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const career = page.getByRole('radiogroup', { name: 'Career statistics' });
  await career.getByRole('radio', { name: 'Batting' }).focus();
  await career.getByRole('radio', { name: 'Batting' }).press('ArrowRight');
  await expect(career.getByRole('radio', { name: 'Fielding' })).toBeFocused();
  await expect(
    page.getByRole('table', { name: 'Fielding' }).getByRole('columnheader', { name: 'FPCT' }),
  ).toBeVisible();
  const postseason = page.getByRole('button', { name: 'Postseason', exact: true });
  await expect(postseason).toBeDisabled();
  await expect(postseason).toHaveAttribute('aria-pressed', 'false');
  await expect(career.getByRole('radio', { name: 'Pitching' })).toBeDisabled();
  await page.setViewportSize(viewport);
  await expect(page.getByLabel('Player bio')).toContainText(/Position.*Bats.*Throws/);
  const scouting = page.getByRole('region', { name: 'Scouting report' });
  await expect(scouting.getByRole('img', { name: /Five scouting traits/ })).toBeVisible();
  await expect(scouting.locator('dd')).toHaveCount(5);
  const quirks = page.getByRole('region', { name: 'Quirks' });
  await expect(quirks.getByRole('list', { name: 'Quirks' })).toContainText('Love for the Game');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(quirks.getByRole('list', { name: 'Quirks' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize(viewport);
  for (const score of await scouting.locator('dd').allTextContents())
    expect(score).toMatch(/^\d+(?:\.\d+)?$/);
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').last().click();
  await expect(
    page
      .getByRole('region', { name: 'Last five results' })
      .getByRole('link', { name: /^[WL] / })
      .first(),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByRole('link', { name: 'Full team schedule' }).click();
  await expect(page).toHaveURL(/\/league\/schedule\?team=/);
  await page.getByRole('tab', { name: 'Upcoming' }).click();
  await expect(page.locator('.slate-matchup')).toHaveCount(3);
  await page.getByRole('link', { name: 'Next page' }).click();
  await expect(page).toHaveURL(/\/league\/schedule\?view=upcoming&page=2&team=/);
  await expect(
    page.getByRole('region', { name: 'Round 6 of 6' }).locator('.slate-matchup'),
  ).toHaveCount(1);
  await page.getByRole('tab', { name: 'Past' }).click();
  await expect(
    page.getByRole('region', { name: 'Round 1 of 6' }).locator('.slate-matchup'),
  ).toHaveCount(1);
  await page.getByRole('link', { name: 'Leaders' }).click();
  await expect(
    page.getByRole('table', { name: 'Home runs' }).getByRole('link').first(),
  ).toBeVisible();
  await expect(
    page.getByRole('table', { name: 'Home runs' }).getByRole('columnheader', { name: 'POS' }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Home runs' })
      .getByRole('columnheader', { name: 'AB', exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Home runs' })
      .locator('tbody tr')
      .first()
      .locator('td')
      .first(),
  ).toHaveText(/^(C|\dB|SS|LF|CF|RF|DH)$/);
  await expect(page.getByRole('table', { name: 'Batting average' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'On-base percentage' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'On-base plus slugging' })).toBeVisible();
  await page.getByRole('tab', { name: 'Pitching' }).click();
  await expect(page.getByRole('table', { name: 'Home runs' })).toHaveCount(0);
  await expect(
    page.getByRole('table', { name: 'Walks and hits per inning pitched' }),
  ).toBeVisible();
  await expect(page.getByRole('table', { name: 'Earned run average' })).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Earned run average' })
      .getByRole('columnheader', { name: 'IP', exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Innings pitched' })
      .getByRole('columnheader', { name: 'IP', exact: true }),
  ).toHaveCount(1);
  await page.getByRole('button', { name: 'Teams', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Team stats' })).toHaveCount(0);
  await expect(
    page.getByRole('table', { name: 'Earned run average' }).locator('tbody tr').first(),
  ).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Earned run average' })
      .getByRole('columnheader', { name: 'IP', exact: true }),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'Batting' }).click();
  await expect(page.getByRole('table', { name: 'On-base percentage' })).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Home runs' })
      .getByRole('columnheader', { name: 'AB', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Season' })).toBeVisible();
});

test('career tabs disable unavailable categories and skip them with the keyboard', async ({
  page,
}) => {
  await page.goto('/league/teams/north-1');
  const batter = page.getByRole('table', { name: 'Primary lineup' }).getByRole('link').first();
  const playerPath = await batter.getAttribute('href');
  if (!playerPath) throw new Error('The lineup player has no profile link.');
  const playerId = playerPath.split('/').pop();
  await page.route(`**/api/players/${playerId}`, async (route) => {
    const response = await route.fetch();
    const player = await response.json();
    if (!player.career) throw new Error('The lineup player has no career profile.');
    const batting = {
      games: 1,
      plateAppearances: 4,
      atBats: 4,
      runs: 0,
      hits: 1,
      homeRuns: 0,
      runsBattedIn: 0,
      walks: 0,
      strikeouts: 1,
      totalBases: 1,
      hitByPitch: 0,
      sacrificeFlies: 0,
    };
    const pitching = {
      appearances: 1,
      starts: 0,
      outs: 3,
      hits: 1,
      runs: 0,
      earnedRuns: 0,
      walks: 0,
      strikeouts: 1,
      pitches: 10,
    };
    await route.fulfill({
      response,
      json: {
        ...player,
        career: {
          ...player.career,
          seasons: [
            {
              seasonId: 'continental-1',
              season: { number: 1, name: 'First season', abbreviation: 'S1' },
              team: player.career.team,
              phase: 'regular',
              batting,
              pitching,
              fielding: [],
              fieldingAvailability: 'unavailable',
            },
          ],
          totals: {
            regular: {
              ...player.career.totals.regular,
              batting,
              pitching,
              fielding: [],
              fieldingAvailability: 'unavailable',
            },
            postseason: {
              ...player.career.totals.postseason,
              batting: null,
              pitching: null,
              fielding: [],
              fieldingAvailability: 'unavailable',
            },
          },
        },
      },
    });
  });
  await batter.click();
  const tabs = page.getByRole('radiogroup', { name: 'Career statistics' });
  const batting = tabs.getByRole('radio', { name: 'Batting' });
  const fielding = tabs.getByRole('radio', { name: 'Fielding' });
  const pitching = tabs.getByRole('radio', { name: 'Pitching' });
  await expect(fielding).toBeDisabled();
  await expect(batting).toHaveAttribute('aria-checked', 'true');
  const postseason = page.getByRole('button', { name: 'Postseason', exact: true });
  await expect(postseason).toBeDisabled();
  await batting.focus();
  await batting.press('ArrowRight');
  await expect(pitching).toBeFocused();
  await expect(pitching).toHaveAttribute('aria-checked', 'true');
  await pitching.press('ArrowRight');
  await expect(batting).toBeFocused();
  await page.getByRole('button', { name: 'Regular season', exact: true }).click();
  await expect(batting).toBeEnabled();
  await expect(batting).toHaveAttribute('aria-checked', 'true');
});

test('changing the season keeps the team leaders view and selector focus', async ({
  page,
  request,
}) => {
  const overview = await (await request.get('/api/league')).json();
  await page.route('**/api/league/seasons?details=1', (route) =>
    route.fulfill({
      json: [
        { number: 1, name: 'Bright Gate Series', abbreviation: 'BGS' },
        { number: 2, name: 'Silver Ridge Series', abbreviation: 'SRS' },
      ],
    }),
  );
  await page.route('**/api/league?season=1', (route) =>
    route.fulfill({
      json: {
        ...overview,
        season: {
          ...overview.season,
          number: 1,
          displayName: 'Bright Gate Series',
          abbreviation: 'BGS',
        },
      },
    }),
  );
  await page.goto('/league/leaders');
  await page.getByRole('button', { name: 'Teams', exact: true }).click();
  const selector = page.getByRole('combobox', { name: 'Season' });
  await selector.focus();
  await expect(selector.locator('option').first()).toHaveText(
    'Latest season · 2: Silver Ridge Series',
  );
  await expect(selector.getByRole('option', { name: '1: Bright Gate Series' })).toHaveCount(1);
  await selector.selectOption('1');
  await expect(page).toHaveURL('/league/leaders?season=1');
  await expect(selector).toBeFocused();
  await expect(page.getByRole('button', { name: 'Teams', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('heading', { name: 'Home runs' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Full stats' })).toHaveAttribute(
    'href',
    /view=teams/,
  );
});

test('leaders show a preparing state and refresh when summaries are ready', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/**/leaders*', (route) => {
    reads++;
    return route.fulfill({
      headers: { 'x-stats-ready': String(reads > 1) },
      json:
        reads === 1
          ? []
          : [
              {
                id: 'north-1-b1',
                name: 'Leader Batter',
                team: { id: 'north-1', name: 'North', location: 'North', abbreviation: 'NOR' },
                batting: {
                  games: 3,
                  atBats: 10,
                  hits: 4,
                  homeRuns: 2,
                  totalBases: 10,
                  walks: 1,
                  plateAppearances: 11,
                  hitByPitch: 0,
                  sacrificeFlies: 0,
                },
                pitching: null,
              },
            ],
    });
  });
  await page.goto('/league/leaders');
  await expect(page.getByText(/preparing/i)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Leader Batter' }).first()).toBeVisible({
    timeout: 12000,
  });
});

test('the teams page ends with team stats sorted by win percentage', async ({ page }) => {
  await page.goto('/league/teams');
  const teamStats = page.getByRole('table', { name: 'Team stats' });
  await expect(teamStats.locator('tbody tr')).toHaveCount(10);
  const headers = teamStats.getByRole('columnheader');
  await expect(headers).toHaveText([
    'Team',
    'W–L',
    'PCT',
    'L10',
    'STRK',
    'RDIFF',
    'HR',
    'AVG',
    'OPS',
    'ERA',
    'WHIP',
  ]);
  const values = (await teamStats.locator('tbody tr td:nth-child(3)').allTextContents()).map(
    (text) => (text === '–' ? -1 : Number(text)),
  );
  expect(values).toEqual([...values].sort((a, b) => b - a));
});

test('player quirks have their own section', async ({ page }) => {
  await page.goto('/league/players/north-1-b1');
  const scouting = page.getByRole('region', { name: 'Scouting report' });
  const quirks = page.getByRole('region', { name: 'Quirks' });
  await expect(scouting).toBeVisible();
  await expect(quirks.getByRole('heading', { name: 'Quirks' })).toBeVisible();
  await expect(quirks.getByRole('list', { name: 'Quirks' })).toContainText('Love for the Game');
  await expect(scouting.getByRole('list', { name: 'Quirks' })).toHaveCount(0);
});

test('player and manager bios show their team and league, with manager records in panels', async ({
  page,
}) => {
  await page.goto('/league/players/north-1-b1');
  const playerBio = page.getByLabel('Player bio');
  await expect(playerBio.getByRole('link', { name: 'Continental Baseball League' })).toBeVisible();
  await expect(playerBio.getByText('Team', { exact: true })).toBeVisible();
  await expect(playerBio.locator('a[href*="/teams/north-1"]')).toBeVisible();
  await expect(playerBio.locator('.player-bio-row').first()).toContainText(/Team.*League/);
  await expect(playerBio.locator('.player-bio-row').nth(1)).toContainText('Position');

  await page.goto('/managers/north-1-manager-1');
  const managerBio = page.getByLabel('Manager bio');
  await expect(managerBio.getByText('Manager', { exact: true })).toBeVisible();
  await expect(managerBio.getByRole('link', { name: 'Continental Baseball League' })).toBeVisible();
  await expect(managerBio.locator('a[href*="/teams/north-1"]')).toBeVisible();
  await expect(managerBio.locator('.player-bio-row').first()).toContainText(/Team.*League/);
  await expect(managerBio.locator('.player-bio-row').nth(1)).toContainText('Role');
  await expect(
    page
      .locator('section.league-panel')
      .filter({ has: page.getByRole('heading', { name: 'Career record' }) }),
  ).toBeVisible();
  await expect(
    page
      .locator('section.league-panel')
      .filter({ has: page.getByRole('heading', { name: 'Season assignments' }) }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('player bio collapses all outfield positions into OF', async ({ page }) => {
  await page.route('**/api/league/players/north-1-b1/career*', async (route) => {
    const response = await route.fetch();
    const player = await response.json();
    await route.fulfill({
      response,
      json: {
        ...player,
        position: 'RF',
        biography: { ...player.biography, secondaryPositions: ['LF', 'CF'] },
      },
    });
  });
  await page.goto('/league/players/north-1-b1');

  const position = page
    .getByLabel('Player bio')
    .locator('.player-bio-row')
    .nth(1)
    .locator('div')
    .first();
  await expect(position.locator('dt')).toHaveText('Position');
  await expect(position.locator('dd')).toHaveText('OF');
});

test('a generated quirk appears on the player page', async ({ page }) => {
  await page.goto('/league/players/north-1-b7');
  const quirks = page.getByRole('region', { name: 'Quirks' });
  await expect(quirks.getByRole('list')).toContainText('Choker');
  await expect(quirks.getByRole('list')).toContainText('Love for the Game');
});

test('player heading shows the injured-list icon only while injured', async ({ page }) => {
  let injured = true;
  await page.route('**/api/players/north-1-b1', async (route) => {
    const response = await route.fetch();
    const player = await response.json();
    await route.fulfill({ response, json: { ...player, onInjuredList: injured } });
  });
  await page.goto('/player/north-1-b1');
  const heading = page.locator('h1.player-name-heading');
  await expect(heading.getByRole('img', { name: 'Injured List' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  injured = false;
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(heading.getByRole('img', { name: 'Injured List' })).toHaveCount(0);
});

test('paused league shows paused pills on live games on the home and schedule views', async ({
  page,
}) => {
  await page.route('**/api/league', async (route) => {
    const response = await route.fetch();
    const league = await response.json();
    league.season.progress.state = 'paused';
    await route.fulfill({ response, json: league });
  });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ['/league', '/league/schedule']) {
      await page.goto(path);
      const game = page
        .locator('.slate-matchup .slate-card-header')
        .filter({ has: page.locator('[data-state="paused"]') })
        .first();
      await expect(game).toBeVisible();
      await expect(game).toHaveAttribute('aria-label', /^Paused · (TOP|BOT) \d+/);
      await expect(game.locator('[data-state="paused"] svg')).toBeVisible();
      await expect(page.locator('.slate-card-header [data-state="live"]')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
  }
});

test('game manager previews use gray jerseys only for the away club', async ({ page }) => {
  await page.goto('/league/schedule');
  await page
    .getByRole('link', { name: /^Live · (TOP|BOT) \d+ · / })
    .first()
    .click();
  await expect(page.locator('.game-controls').getByRole('status')).toHaveText('Final', {
    timeout: 25000,
  });
  const tabs = page.getByRole('tablist', { name: 'Team box scores' });
  const teams = tabs.getByRole('tab');
  await teams.first().click();
  const away = page.locator('[role="tabpanel"]:visible .manager-box a[href*="/managers/"]').first();
  await expect(away).toBeVisible();
  await away.hover();
  const tooltip = page.locator('.player-preview-tooltip');
  const jersey = tooltip.locator('[data-asset^="jerseys/"] [data-fill="primary"]').first();
  await expect(jersey).toHaveCSS('fill', 'rgb(228, 238, 237)');
  await teams.nth(1).click();
  const home = page.locator('[role="tabpanel"]:visible .manager-box a[href*="/managers/"]').first();
  await expect(home).toBeVisible();
  await home.hover();
  await expect(
    page
      .locator('.player-preview-tooltip')
      .locator('[data-asset^="jerseys/"] [data-fill="primary"]')
      .first(),
  ).not.toHaveCSS('fill', 'rgb(228, 238, 237)');
});

test('the overview shows only the current round while a game is live', async ({ page }) => {
  await page.route('**/api/league', async (route) => {
    const response = await route.fetch();
    const league = await response.json();
    const upcoming = league.upcoming;
    const score = { runs: 0, hits: 0, errors: 0, innings: [] };
    await route.fulfill({
      response,
      json: {
        ...league,
        previous: { ...upcoming, number: 1 },
        upcoming: {
          ...upcoming,
          number: 2,
          games: upcoming.games.map((game: object, index: number) =>
            index === 0
              ? {
                  ...game,
                  status: { state: 'live', inning: 1, batting: 'away', away: score, home: score },
                }
              : game,
          ),
        },
        season: { ...league.season, progress: { state: 'live', slate: 2 } },
      },
    });
  });
  await page.goto('/league');
  await expect(page.getByRole('region', { name: 'Current round' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Previous round' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Upcoming round' })).toHaveCount(0);
});
