import { expect, test } from '@playwright/test';

test('a direct team link avoids directory and overview requests', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  await page.goto('/teams/north-1');
  await expect(page.getByRole('region', { name: 'Manager' })).toBeVisible();
  expect(requests).toContain('/api/teams/north-1/context');
  expect(requests).not.toContain('/api/teams');
  expect(requests).not.toContain('/api/leagues/continental');
  expect(requests).not.toContain('/api/teams/modifiers');
  const detail = requests.filter((path) => path === '/api/leagues/continental/teams/north-1');
  expect(detail).toHaveLength(1);
});

test('team performance and transactions are available from the team tabs', async ({ page }) => {
  await page.goto('/teams/north-1?league=continental');
  await page
    .getByRole('navigation', { name: 'Team sections' })
    .getByRole('link', { name: 'Performance' })
    .click();
  const history = page.getByRole('table', { name: 'Season performance' });
  await expect(history).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Current season' })).toHaveCount(0);
  await expect(history.getByRole('columnheader')).toHaveText([
    'Season',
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
  await expect(page.getByRole('heading', { name: 'Farm performance' })).toBeVisible();
  await page.route('**/teams/north-1/transactions*', (route) =>
    route.fulfill({
      json: {
        entries: [
          {
            id: 'test-transaction',
            player: { id: 'test-player', name: 'Test Player' },
            team: { id: 'north-1', name: 'North' },
            kind: 'signing',
            occurredAt: Date.UTC(2026, 0, 1),
            contract: {
              salary: 100,
              seasons: 2,
              totalGuarantee: 200,
              status: 'active',
              employer: { id: 'north-1', name: 'North' },
            },
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await page
    .getByRole('navigation', { name: 'Team sections' })
    .getByRole('link', { name: 'Office' })
    .click();
  await expect(page.getByRole('heading', { name: 'Front office' })).toHaveCount(0);
  const previous = page.getByRole('button', { name: 'Previous', exact: true });
  await expect(previous).toBeDisabled();
  await expect(previous).toHaveCSS('cursor', 'not-allowed');
  const entry = page.locator('.transaction-table tbody tr').first();
  await expect(entry).toBeVisible();
  await expect(entry).toContainText('credits');
  await expect(entry.locator('time')).not.toContainText('1969');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(entry).toBeVisible();
  await page.route('**/teams/north-1/transactions*', (route) =>
    route.fulfill({ json: { entries: [], nextCursor: null } }),
  );
  await page.reload();
  await page
    .getByRole('navigation', { name: 'Team sections' })
    .getByRole('link', { name: 'Office' })
    .click();
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await expect(next).toBeDisabled();
  await expect(next).toHaveCSS('cursor', 'not-allowed');
});

test('performance leaders and streaks use roster player identities', async ({ page }) => {
  await page.route('**/teams/north-1/performance', async (route) => {
    const response = await route.fetch();
    const performance = await response.json();
    const batter = { id: 'north-1-b1', name: 'Test Batter' };
    const pitcher = { id: 'north-1-p1', name: 'Test Pitcher' };
    await route.fulfill({
      response,
      json: {
        ...performance,
        statsReady: true,
        hittingReady: true,
        extraStreaksReady: true,
        leaders: [{ metric: 'homeRuns', value: 4, players: [batter] }],
        hittingStreaks: [{ ...batter, games: 3 }],
        reachingStreaks: [{ ...batter, games: 5 }],
        scorelessStreaks: [{ ...pitcher, outs: 13 }],
        qualityStartStreaks: [{ ...pitcher, starts: 3 }],
      },
    });
  });
  await page.goto('/teams/north-1?league=continental');
  await page.getByRole('tab', { name: 'Performance' }).click();
  for (const title of [
    'Qualified team leaders',
    'Current hitting streaks',
    'Reaching-base streaks',
    'Scoreless pitching streaks',
    'Quality start streaks',
  ]) {
    const section = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    await expect(section.locator('.roster-portrait .player-portrait')).toBeVisible();
    await expect(section.locator('.league-roster-stats')).toBeVisible();
    await expect(section.getByRole('link')).toHaveAttribute('href', /^\/player\/north-1-/);
  }
  await expect(page.getByText('5 games')).toBeVisible();
  await expect(page.getByText('3 starts')).toBeVisible();
  await expect(page.getByText('4.1 IP')).toBeVisible();
  const hitting = page.getByRole('table', { name: 'Current hitting streaks' });
  const reaching = page.getByRole('table', { name: 'Reaching-base streaks' });
  const hittingBox = await hitting.boundingBox();
  const reachingBox = await reaching.boundingBox();
  expect(reachingBox!.x).toBeGreaterThan(hittingBox!.x + hittingBox!.width);
  const headerColor = await page
    .getByRole('table', { name: 'Season performance' })
    .getByRole('columnheader')
    .first()
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  await expect(hitting.getByRole('columnheader').first()).toHaveCSS(
    'background-color',
    headerColor,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const narrowHitting = await hitting.boundingBox();
  const narrowReaching = await reaching.boundingBox();
  expect(narrowReaching!.y).toBeGreaterThan(narrowHitting!.y + narrowHitting!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('tab', { name: 'Roster' }).click();
  const rosterHeader = page
    .getByRole('table', { name: 'Primary lineup' })
    .getByRole('columnheader')
    .first();
  await expect(rosterHeader).toHaveCSS('background-color', headerColor);
});

test('teams are grouped by league and division, with identity and season details', async ({
  page,
}) => {
  await page.goto('/teams');
  await expect(page.getByRole('heading', { name: 'Teams', level: 1 })).toBeVisible();
  const league = page.getByRole('region', { name: 'Continental Baseball League' });
  const division = league.getByRole('region', { name: 'North' });
  const card = division.locator('a[href^="/teams/north-1"]');
  await expect(card).toBeVisible();
  await expect(card.locator('.portrait-sample-mark')).toBeVisible();
  await expect(card.getByRole('img', { name: /^Team colors:/ })).toBeVisible();
  await expect(card.getByText('Record', { exact: true })).toBeVisible();
  await expect(card.getByText('Division', { exact: true })).toBeVisible();
  await expect(card.getByText('Home city', { exact: true })).toBeVisible();
  await card.focus();
  await expect(card).toBeFocused();
  await card.press('Enter');
  await expect(page).toHaveURL(/\/teams\/north-1(?:\?|$)/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const manager = page.getByRole('region', { name: 'Manager' });
  await expect(manager.locator('.team-manager-identity .player-portrait')).toBeVisible();
  await expect(manager.locator('.team-manager-identity')).toHaveAttribute('href', /\/managers\//);
  await expect(manager.getByText('Manager change stats')).toBeVisible();
  await expect(manager.getByText('Lineup changes')).toBeVisible();
  await expect(manager.getByText('Rotation changes')).toBeVisible();
  await expect(manager.getByText('Mandatory changes')).toBeVisible();
  await expect(manager.getByText('In-game tactics')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Coaching staff' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/teams');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('league team and player links open their standalone pages and old links redirect', async ({
  page,
}) => {
  await page.goto('/leagues/continental/teams');
  const team = page.locator('a[href^="/teams/north-1"]').first();
  await team.click();
  await expect(page).toHaveURL(/\/teams\/north-1(?:\?|$)/);
  const player = page.locator('a[href^="/player/north-1-"]').first();
  await expect(player).toBeVisible();
  await player.click();
  await expect(page).toHaveURL(/\/player\/north-1-/);
  await page.goto('/leagues/continental/teams/north-1?season=1');
  await expect(page).toHaveURL(/\/teams\/north-1\?season=1&league=continental$/);
  await page.goto('/leagues/continental/players/north-1-b1');
  await expect(page).toHaveURL('/player/north-1-b1');
});

test('the teams page handles empty and failed reads', async ({ page }) => {
  await page.route('**/api/teams', (route) => route.fulfill({ json: [] }));
  await page.goto('/teams');
  await expect(page.getByText('No teams are available yet.')).toBeVisible();
  await page.unroute('**/api/teams');
  await page.route('**/api/teams', (route) => route.fulfill({ status: 500, json: {} }));
  await page.reload();
  await expect(page.getByText('The teams could not be loaded.')).toBeVisible();
});

test('new teams display a pending indicator', async ({ page }) => {
  await page.route('**/api/teams', async (route) => {
    const response = await route.fetch();
    const leagues = await response.json();
    leagues[0].divisions[0].teams[0].pending = true;
    await route.fulfill({ response, json: leagues });
  });
  await page.goto('/teams');
  const indicator = page.getByRole('img', { name: 'pending' });
  await expect(indicator).toBeVisible();
  await indicator.hover();
  await expect(page.getByRole('tooltip')).toHaveText('pending');
});

test('a manager profile opens from a team and shows available records', async ({ page }) => {
  await page.goto('/teams/north-1?league=continental');
  const manager = page.getByRole('region', { name: 'Manager' });
  const link = manager.locator('.team-manager-identity');
  await expect(link).toBeVisible();
  const managerName = await link.locator('strong').innerText();
  await link.click();
  await expect(page).toHaveURL(/\/managers\//);
  await expect(page.getByRole('heading', { level: 1, name: managerName })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Career' })).toBeVisible();
});

test('the team manager section stays aligned on wide and narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/teams/north-1?league=continental');
  const section = page.getByRole('region', { name: 'Manager' });
  const identity = section.locator('.team-manager-identity');
  const statistics = section.locator('.team-manager-statistics');
  await expect(identity).toBeVisible();
  const left = await identity.boundingBox();
  const right = await statistics.boundingBox();
  expect(left).not.toBeNull();
  expect(right).not.toBeNull();
  expect(right!.x - (left!.x + left!.width)).toBeLessThanOrEqual(24);
  expect(Math.abs(right!.y - left!.y)).toBeLessThanOrEqual(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(statistics).toBeVisible();
  const mobileIdentity = await identity.boundingBox();
  const mobileStats = await statistics.boundingBox();
  expect(mobileStats!.y).toBeGreaterThanOrEqual(mobileIdentity!.y + mobileIdentity!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
