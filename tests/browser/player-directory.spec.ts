import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { PlayerDirectory, WorldPlayer } from '#models/player-directory';
import type { DirectoryLeague } from '#models/league/team-directory';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { TeamBoxScore } from '#models/game-result';

test('long player names stay on one line beside card badges', async ({ page, request }) => {
  const directory = (await (await request.get('/api/players')).json()) as PlayerDirectory;
  const player = directory.entries[0];
  if (!player) throw new Error('Expected a player directory entry.');
  const name = 'Juan Pablo Armenta Saavedra';
  await page.route('**/api/players?*', (route) =>
    route.fulfill({
      json: {
        ...directory,
        entries: [{ ...player, name, firstName: 'Juan Pablo', lastName: 'Armenta Saavedra' }],
      },
    }),
  );
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/players');
  const cardName = page.locator('.player-card-name').first();
  await expect(cardName).toHaveAttribute('title', name);
  await expect(cardName).toHaveText(name);
  const parts = cardName.locator('.player-card-name-part');
  await expect(parts).toHaveCount(2);
  await expect(parts.first()).toHaveCSS('white-space', 'nowrap');
  await expect(parts.first()).toHaveCSS('text-overflow', 'ellipsis');
  expect(
    await parts.evaluateAll((elements) => elements.some((el) => el.scrollWidth > el.clientWidth)),
  ).toBeTruthy();
  expect(
    await parts.evaluateAll((elements) =>
      elements.every(
        (element) =>
          element.getBoundingClientRect().top === elements[0].getBoundingClientRect().top,
      ),
    ),
  ).toBeTruthy();
});

test('player pagination uses the stats controls and preserves filters', async ({ page }) => {
  await page.route('**/api/players?*', async (route) => {
    const response = await route.fetch();
    const data = (await response.json()) as PlayerDirectory;
    const current = new URL(route.request().url()).searchParams.get('page');
    await route.fulfill({ json: { ...data, hasNext: current === '1' } });
  });
  await page.goto('/players?position=P');
  const pagination = page.locator('.ui-pagination');
  await expect(pagination.getByText('Page 1', { exact: true })).toBeVisible();
  await expect(pagination.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await pagination.getByRole('button', { name: 'Next' }).click();
  await expect(page).toHaveURL(/position=P.*page=2/);
  await expect(pagination.getByText('Page 2', { exact: true })).toBeVisible();
  await expect(pagination.getByRole('button', { name: 'Next' })).toBeDisabled();
  await pagination.getByRole('button', { name: 'Previous' }).click();
  await expect(page).toHaveURL(/position=P$/);
});

test('player filters keep focus, cascade and open a reloadable world profile', async ({
  page,
  request,
}) => {
  const leagues = (await (await request.get('/api/teams')).json()) as DirectoryLeague[];
  const league = leagues.find((entry) =>
    entry.divisions.some((division) => division.teams.some((team) => team.id === 'north-1')),
  )!;
  expect(league.classification).toBeTruthy();
  await page.goto('/players');
  await expect(page.getByRole('combobox', { name: 'Surname initial' })).toHaveCount(0);
  await expect(
    page.locator('.player-directory-filters .ui-select-field > .visually-hidden'),
  ).toHaveCount(6);
  await page.getByRole('combobox', { name: 'Gender' }).selectOption('F');
  await expect(page).toHaveURL(/gender=F/);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Gender' })).toHaveValue('F');
  await page.getByRole('combobox', { name: 'Gender' }).selectOption('');
  const filter = page.getByRole('combobox', { name: 'Position', exact: true });
  await filter.focus();
  await filter.selectOption('P');
  await expect(page).toHaveURL(/position=P/);
  await expect(filter).toBeFocused();
  await page.getByRole('combobox', { name: 'League tier' }).selectOption(league.classification!);
  await page.getByRole('combobox', { name: 'League', exact: true }).selectOption(league.id);
  await page.getByRole('combobox', { name: 'Team', exact: true }).selectOption('north-1');
  await expect(page).toHaveURL(/position=P.*tier=.*league=.*team=north-1/);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Team', exact: true })).toHaveValue('north-1');
  await expect(page.locator('.player-card-link').first()).toBeVisible();
  await page.getByRole('combobox', { name: 'League tier' }).selectOption('');
  await expect(page.getByRole('combobox', { name: 'League', exact: true })).toHaveValue('');
  await expect(page.getByRole('combobox', { name: 'Team', exact: true })).toHaveValue('');
  await expect(page.locator('.player-card-link').first()).toBeVisible();
  const card = page.locator('.player-card-link').first();
  await expect(card.locator('.player-portrait')).toBeVisible();
  await expect(card.locator('.player-league-icon')).toBeVisible();
  await expect(card.locator('.player-summary-positions')).not.toBeEmpty();
  await expect(card.locator('.player-summary-positions')).toHaveCount(1);
  await expect(card.locator('.player-summary-positions')).toHaveCSS('border-top-width', '0px');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: join(tmpdir(), 'player-directory-narrow.png'), fullPage: true });
  const name = await card.locator('.player-summary-name').innerText();
  await card.click();
  await expect(page).toHaveURL(/\/player\/[^/?]+$/);
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
});

test('position badges stay compact and use UTIL for more than three positions', async ({
  page,
  request,
}) => {
  const directory = (await (await request.get('/api/players?letter=A')).json()) as PlayerDirectory;
  const player = directory.entries[0];
  if (!player) throw new Error('Expected the player directory to contain an entry.');

  let positions = ['C', '1B', '2B'];
  await page.route('**/api/players?*', (route) =>
    route.fulfill({
      json: { ...directory, entries: [{ ...player, positions }] },
    }),
  );
  await page.goto('/players?letter=A');

  const badge = page.locator('.player-summary-positions').first();
  await expect(badge).toHaveText('C / 1B / 2B');
  await expect(badge).toHaveCSS('white-space', 'nowrap');
  await expect(badge).toHaveCSS('flex-wrap', 'nowrap');
  expect(
    Number.parseFloat(await badge.evaluate((element) => getComputedStyle(element).fontSize)),
  ).toBeCloseTo(9.6, 1);

  positions = ['RF', 'LF', 'CF'];
  await page.reload();
  await expect(badge).toHaveText('OF');

  positions = ['RF', 'LF', 'CF', '1B'];
  await page.reload();
  await expect(badge).toHaveText('OF / 1B');

  positions = ['C', '1B', '2B', 'SS'];
  await page.reload();
  await expect(badge).toHaveText('UTIL');
  await expect(badge).toHaveAttribute('aria-label', 'Positions: C / 1B / 2B / SS');
});

test('matchup and box-score names show a delayed card, support focus and dismiss on Escape', async ({
  page,
}) => {
  const batter = exhibitionFixture.away.lineup[0];
  const naturalPositions = ['SS', '2B', 'P'];
  expect(batter.position).not.toBe(naturalPositions.join(' / '));
  await page.route(`**/api/players/${encodeURIComponent(batter.id)}/card`, (route) =>
    route.fulfill({ json: { id: batter.id, name: batter.name, positions: naturalPositions } }),
  );
  const empty: TeamBoxScore = {
    runs: 0,
    hits: 0,
    errors: 0,
    innings: [],
    fairContacts: 0,
    groundBalls: 0,
    batting: [
      {
        playerId: batter.id,
        atBats: 0,
        runs: 0,
        hits: 0,
        runsBattedIn: 0,
        walks: 0,
        strikeouts: 0,
      },
    ],
    pitching: { outs: 0, hits: 0, runs: 0, walks: 0, strikeouts: 0, pitches: 0 },
  };
  await page.route('**/api/exhibition*', (route) =>
    route.fulfill({
      json: {
        cursor: 0,
        events: [],
        snapshot: {
          ...exhibitionFixture,
          status: 'playing',
          lastBallInPlay: null,
          latest: null,
          boxScore: { away: empty, home: { ...empty, batting: [] } },
          lineScore: { away: { ...empty, innings: [] }, home: { ...empty, innings: [] } },
          recentPlays: [],
          atBat: { batterId: batter.id, pitches: [] },
          position: {
            inning: 1,
            batting: 'away',
            batterId: batter.id,
            outs: 0,
            count: { balls: 0, strikes: 0 },
            bases: [null, null, null],
            runs: { away: 0, home: 0 },
          },
        },
      },
    }),
  );
  await page.goto('/exhibition');
  const name = page.locator('.live-matchup').getByText(batter.name, { exact: true });
  await name.hover();
  const tooltip = page.locator('.player-preview-tooltip');
  await expect(tooltip).not.toBeVisible();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(exhibitionFixture.away.name);
  await expect(tooltip.locator('.player-summary-positions')).toHaveText('SS / 2B / P');
  await expect(page.getByRole('tooltip')).toContainText('SS / 2B / P');
  await page.screenshot({ path: join(tmpdir(), 'player-hover-preview.png') });
  await page.keyboard.press('Escape');
  await expect(tooltip).not.toBeVisible();
  await page.getByRole('heading', { name: 'Box score', exact: true }).hover();
  const boxName = page.locator('.game-box-table').getByText(batter.name, { exact: true }).first();
  await boxName.focus();
  await expect(tooltip).toBeVisible();
  await expect(tooltip.locator('.player-portrait').first()).toBeVisible();
  await expect(tooltip.locator('.player-summary-positions')).toHaveText('SS / 2B / P');
  await page.keyboard.press('Escape');
  await expect(tooltip).not.toBeVisible();
});

test('recent results align opponents despite different name and decision lengths', async ({
  page,
  request,
}) => {
  const league = await (await request.get('/api/league')).json();
  const team = league.divisions[0].teams[0];
  const detail = await (await request.get(`/api/league/teams/${team.id}`)).json();
  const base = detail.nextGames[0] ?? detail.recentResults[0];
  expect(base).toBeTruthy();
  detail.recentResults = ['Short Club', 'A club with a much longer name', 'Medium Club'].map(
    (name, index) => ({
      ...base,
      id: `alignment-${index}`,
      slate: index + 1,
      home: { ...base.home, id: team.id },
      away: { ...base.away, id: `opponent-${index}`, name },
      status: { ...base.status, home: { runs: 3 }, away: { runs: index } },
      pitcherDecisions: {
        winner: index === 1 ? 'A pitcher with a very long name' : 'Winner',
        loser: 'Loser',
      },
    }),
  );
  await page.route(`**/api/leagues/continental/teams/${team.id}*`, (route) =>
    route.fulfill({ json: detail }),
  );
  await page.goto(`/league/teams/${team.id}`);
  const results = page.getByRole('region', { name: 'Last five results' });
  const opponents = results.locator('.next-games li > a:nth-child(2)');
  await expect(opponents).toHaveCount(3);
  const checkAlignment = async () => {
    const lefts = await opponents.evaluateAll((links) =>
      links.map((link) => link.getBoundingClientRect().left),
    );
    expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThan(1);
  };
  await expect(results.locator('.schedule-pitcher-decisions')).toHaveCount(3);
  await checkAlignment();
  await page.setViewportSize({ width: 390, height: 844 });
  await checkAlignment();
  await results.screenshot({ path: join(tmpdir(), 'team-recent-results-aligned.png') });
});

test('manager box uses the season assignment and shares the portrait capsule preview', async ({
  page,
  request,
}) => {
  const league = await (await request.get('/api/league')).json();
  const [away, home] = league.divisions[0].teams;
  const detail = await (await request.get(`/api/league/teams/${away.id}?season=1`)).json();
  const empty: TeamBoxScore = {
    runs: 0,
    hits: 0,
    errors: 0,
    innings: [],
    fairContacts: 0,
    groundBalls: 0,
    batting: [],
    pitching: { outs: 0, hits: 0, runs: 0, walks: 0, strikeouts: 0, pitches: 0 },
  };
  await page.route('**/api/league/games/manager-preview*', (route) =>
    route.fulfill({
      json: {
        cursor: 0,
        events: [],
        snapshot: {
          ...exhibitionFixture,
          away: { ...exhibitionFixture.away, ...away, leagueId: 'continental', seasonNumber: 1 },
          home: { ...exhibitionFixture.home, ...home, leagueId: 'coastal', seasonNumber: 1 },
          status: 'playing',
          latest: null,
          lastBallInPlay: null,
          boxScore: { away: empty, home: empty },
          lineScore: { away: empty, home: empty },
          recentPlays: [],
          atBat: { batterId: exhibitionFixture.away.lineup[0].id, pitches: [] },
          position: {
            inning: 1,
            batting: 'away',
            batterId: exhibitionFixture.away.lineup[0].id,
            outs: 0,
            count: { balls: 0, strikes: 0 },
            bases: [null, null, null],
            runs: { away: 0, home: 0 },
          },
        },
      },
    }),
  );
  await page.goto('/league/games/manager-preview');
  const section = page.getByRole('table', { name: `Manager · ${away.abbreviation}` });
  const manager = section.getByRole('link', { name: detail.manager.name, exact: true });
  await manager.hover();
  const tooltip = page.locator('.player-preview-tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip.locator('.player-position-capsule')).toHaveText('M');
  await expect(tooltip.locator('.player-summary-name')).toHaveText(detail.manager.name);
  await expect(tooltip.locator('.player-team-name')).toHaveText(away.name);
  await expect(tooltip.locator('[data-portrait-age]')).toHaveCount(1);
  const portrait = await tooltip.locator('.player-card-portrait').boundingBox();
  const capsule = await tooltip.locator('.player-summary-positions').boundingBox();
  expect(capsule!.x).toBeCloseTo(portrait!.x);
  expect(capsule!.y + capsule!.height).toBeCloseTo(portrait!.y + portrait!.height);
  await page.screenshot({ path: join(tmpdir(), 'manager-box-preview.png') });
  await page.keyboard.press('Escape');
  await expect(tooltip).not.toBeVisible();
  const tabs = page.getByRole('tablist', { name: 'Team box scores' });
  const teamLink = page.getByRole('link', { name: 'Go to team' });
  await expect(teamLink).toHaveAttribute('href', `/teams/${away.id}?season=1&league=continental`);
  const tabsBounds = (await tabs.boundingBox())!;
  const linkBounds = (await teamLink.boundingBox())!;
  expect(linkBounds.x).toBeGreaterThan(tabsBounds.x + tabsBounds.width);
  expect(linkBounds.y).toBeCloseTo(tabsBounds.y, 0);
  await tabs.getByRole('tab').first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(teamLink).toHaveAttribute('href', `/teams/${home.id}?season=1&league=coastal`);
  await page.keyboard.press('ArrowLeft');
  await expect(teamLink).toHaveAttribute('href', `/teams/${away.id}?season=1&league=continental`);
  await page.setViewportSize({ width: 390, height: 844 });
  await manager.hover();
  await expect(tooltip).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await teamLink.click();
  await expect(page).toHaveURL(`/teams/${away.id}?season=1&league=continental`);
});

test('unsigned bios display natural positions in the shared layout and have no league scouting comparison', async ({
  page,
}) => {
  const player: WorldPlayer = {
    id: 'unsigned-bio',
    name: 'Unsigned Natural',
    positions: ['SS', '2B', 'P'],
    biography: { age: 24, bats: 'left', throws: 'right', nickname: 'Natural' },
  };
  await page.route('**/api/players/unsigned-bio', (route) => route.fulfill({ json: player }));
  await page.goto('/players/unsigned-bio');
  await expect(page.getByRole('heading', { name: player.name, exact: true })).toBeVisible();
  await expect(page.locator('.player-profile-portrait .player-portrait')).toBeVisible();
  const bio = page.locator('.player-bio');
  await expect(bio.locator('dt').first()).toHaveText('Position');
  await expect(bio.locator('dd').first()).toHaveText('SS / 2B / P');
  await expect(page.getByRole('region', { name: 'Grading', exact: true })).toHaveText(
    'Not scouted',
  );
  await expect(page.getByText('Awaiting the next scouting review.', { exact: true })).toHaveCount(
    0,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('shows farm pitching in the career scope without adding it to the game log', async ({
  page,
  request,
}) => {
  const directory = (await (await request.get('/api/players?letter=A')).json()) as PlayerDirectory;
  const card = directory.entries.find(({ team }) => team)!;
  const player = (await (await request.get(`/api/players/${card.id}`)).json()) as WorldPlayer;
  const pitching = {
    appearances: 1,
    starts: 1,
    outs: 17,
    hits: 4,
    runs: 2,
    earnedRuns: 2,
    walks: 1,
    strikeouts: 5,
    pitches: 80,
    hitBatters: 0,
    homeRunsAllowed: 0,
    battersFaced: 22,
    strikes: 50,
    groundOuts: 4,
    airOuts: 3,
  };
  const totals = {
    batting: null,
    pitching,
    fielding: [],
    fieldingAvailability: 'unavailable' as const,
  };
  const farm = {
    totals,
    seasons: [
      {
        ...totals,
        seasonId: 'farm-2026',
        phase: 'regular',
        farmTier: 'earth',
        season: { number: 2026, name: '', abbreviation: '' },
        team: { id: 'north-1', name: 'North Club', abbreviation: 'NOR-F', location: 'North' },
      },
    ],
  };
  await page.route(`**/api/players/${card.id}`, (route) =>
    route.fulfill({ json: { ...player, career: { ...player.career!, farm } } }),
  );
  await page.goto(`/players/${card.id}`);
  const career = page.getByRole('region', { name: 'Career statistics' });
  await expect(career.getByText('NOR-F')).toHaveCount(0);
  await career.getByRole('button', { name: 'Farm', exact: true }).click();
  await career.getByRole('radio', { name: 'Pitching' }).click();
  await expect(career.getByText('2026: Earth farm')).toBeVisible();
  await expect(career.getByText('NOR-F')).toBeVisible();
  await expect(career.getByRole('cell', { name: '5.2', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Game log' }).getByText('NOR-F')).toHaveCount(0);
  await career.getByRole('button', { name: 'Regular season' }).click();
  await expect(career.getByText('NOR-F')).toHaveCount(0);
});
