import { expect, test } from '@playwright/test';
import type { ExhibitionUpdate } from '#models/exhibition';
import type { LeagueSlate } from '#models/league';

test('the league home links to a deep roster page shared by spectators', async ({ page, context }) => {
  await page.goto('/league');
  await expect(page.getByRole('heading', { name: 'Continental Baseball League' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Season 1' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Schedule', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: /Upcoming slate/i })).toBeVisible();
  await page.getByRole('link', { name: 'North', exact: true }).click();
  await expect(page).toHaveURL('/league/teams#north');
  const firstTeam = page.locator('#north').getByRole('link').first();
  const teamName = (await firstTeam.locator('span').nth(1).innerText()).replace(/\s+\d+–\d+$/, '');
  await expect(firstTeam.locator('.league-record')).toHaveText(/^\d+–\d+$/);
  await firstTeam.click();
  await expect(page.getByRole('heading', { name: teamName, exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Batting order' }).locator('tbody tr')).toHaveCount(9);
  await expect(page.getByRole('region', { name: 'Starting rotation' }).locator('tbody tr')).toHaveCount(5);
  await expect(page.getByRole('region', { name: 'Bench' }).locator('tbody tr')).toHaveCount(4);
  await expect(page.getByRole('region', { name: 'Bullpen' }).locator('tbody tr')).toHaveCount(7);
  await expect(page.getByRole('region', { name: 'Next five games' }).locator('li')).toHaveCount(5);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Teams' })).toBeVisible();

  const spectator = await context.newPage();
  await spectator.setViewportSize({ width: 390, height: 844 });
  await spectator.goto(page.url());
  await expect(spectator.getByRole('heading', { name: teamName, exact: true })).toBeVisible();
  await expect(spectator.getByRole('link', { name: 'Exhibition' })).toBeVisible();
  expect(await spectator.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('the schedule opens a specific slate and links to its teams', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/league/schedule?slate=2');
  await expect(page.getByRole('heading', { name: 'Schedule', exact: true })).toBeVisible();
  const slate = await (await request.get('/api/league/schedule?slate=2')).json() as LeagueSlate;
  const slateRegion = page.getByRole('region', { name: 'Slate 2 of 6' });
  const scheduleTabs = page.getByRole('tablist', { name: 'Schedule' });
  const upcoming = scheduleTabs.getByRole('tab', { name: 'Upcoming' });
  const current = scheduleTabs.getByRole('tab', { name: 'Current' });
  const past = scheduleTabs.getByRole('tab', { name: 'Past' });
  await expect(upcoming).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Slate 1 of 6' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Slate 3 of 6' })).toBeVisible();
  for (const { away, home } of slate.games) {
    await expect(slateRegion.locator(`a[href="/league/teams/${away.id}"]`)).toBeVisible();
    await expect(slateRegion.locator(`a[href="/league/teams/${home.id}"]`)).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole('link', { name: /Next page/i }).click();
  await expect(page).toHaveURL('/league/schedule?view=upcoming&page=2');
  await expect(page.getByRole('link', { name: /Previous page/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /Next page/i })).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL('/league/schedule?view=upcoming&page=2');
  await expect(page.getByRole('link', { name: /Previous page/i })).toBeVisible();

  const jump = page.getByRole('spinbutton', { name: 'Go to slate' });
  await jump.fill('3.0');
  await jump.press('Enter');
  await expect(page).toHaveURL('/league/schedule?slate=3.0');
  await expect(page.getByRole('heading', { name: 'Slate 3 of 6' })).toBeVisible();
  await upcoming.press('ArrowLeft');
  await expect(current).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Slate 1 of 6' })).toBeVisible();
  await past.click();
  await expect(page.getByText('No completed slates yet.')).toBeVisible();
});

test('home links to the league directory, which explains how to set up an empty world', async ({ page }) => {
  await page.route('**/api/leagues', (route) => route.fulfill({ json: [] }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'The Baseball' })).toBeVisible();
  await page.getByRole('link', { name: 'Browse leagues' }).click();
  await expect(page).toHaveURL('/leagues');
  await expect(page.getByRole('heading', { name: 'No league yet' })).toBeVisible();
  await expect(page.getByText('npm run setup:league', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Exhibition' })).toBeVisible();
});

test('a live schedule score links to the game viewer and its final box score', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/league/schedule');
  const first = page.getByRole('region', { name: 'Slate 1 of 6' });
  const activeGame = first.getByRole('link', { name: /^Live · (TOP|BOT) \d+ · / }).first();
  await expect(activeGame).toBeVisible();
  const href = await activeGame.getAttribute('href');
  const headerLink = page.locator(`a[href="${href}"]`);
  const live = first.locator(`a[href="${href}"]`);
  await expect(first.locator('.league-panel-heading [data-state=live]')).toBeVisible();
  const card = first.locator('.slate-matchup').filter({ has: headerLink });
  await expect(card.locator('.slate-card-header [data-state=live]')).toBeVisible();
  const line = card.getByRole('table', { name: 'Line score' });
  const compact = card.locator('.slate-card-score');
  const nextCard = first.locator('.slate-matchup').nth(1);
  const originalTop = await nextCard.evaluate((element) => element.getBoundingClientRect().top + window.scrollY);
  await expect(line).toBeHidden();
  await expect(compact.locator('.league-record').first()).toHaveText(/^\d+–\d+$/);
  await card.hover();
  await expect(line.getByRole('columnheader', { name: '9', exact: true })).toBeVisible();
  await expect(compact).toHaveCount(0);
  expect(await nextCard.evaluate((element) => element.getBoundingClientRect().top + window.scrollY)).toBe(originalTop);
  await page.getByRole('heading', { name: 'Schedule', exact: true }).hover();
  await expect(line).toBeHidden();
  const innings = card.getByRole('button', { name: 'Innings' });
  await innings.press('Enter');
  await expect(line).toBeVisible();
  await innings.press('Escape');
  await expect(line).toBeHidden();
  const header = (await live.boundingBox())!;
  await live.click({ position: { x: header.width / 2, y: header.height / 2 } });
  await expect(page.getByRole('region', { name: 'Live score', exact: true })).toBeVisible();
  await expect(page.getByText('League rules')).toHaveCount(0);
  await expect(page.getByLabel('Latest pitch')).toContainText('mph');
  await expect(page.getByRole('status')).toHaveText('Final', { timeout: 25_000 });
  await expect(page.getByRole('table', { name: 'Line score' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('Final');
  await page.goto('/league/schedule?slate=1');
  const completedCard = page.getByRole('region', { name: 'Slate 1 of 6' }).locator('.slate-matchup')
    .filter({ has: page.getByRole('link', { name: /^Final · / }) }).first();
  await completedCard.hover();
  await expect(completedCard.getByRole('table', { name: 'Line score' })).toBeVisible();

  await page.route(`**/api${href}*`, async (route) => {
    const response = await route.fetch();
    const update = await response.json() as ExhibitionUpdate;
    const snapshot = update.snapshot;
    if (snapshot.status !== 'final') throw new Error('Expected a completed game for the archive view');
    await route.fulfill({ response, json: {
      ...update, events: [], historyAvailable: false,
      snapshot: { ...snapshot, latest: null, lastBallInPlay: null, atBat: { ...snapshot.atBat, pitches: [] }, result: { ...snapshot.result, plays: [] } },
    } });
  });
  await page.goto(href!);
  await expect(page.getByText(/Detailed play history has expired/)).toBeVisible();
  await expect(page.getByRole('table', { name: 'Line score' })).toBeVisible();
});

test('league rules, standings, leaders, player pages, and club schedules are reachable', async ({ page }) => {
  await page.goto('/league');
  await expect(page.getByRole('region', { name: 'League rules' })).toContainText('Postseason');
  await page.getByRole('link', { name: 'Standings' }).click();
  const table = page.getByRole('table', { name: 'North', exact: true });
  await expect(table.locator('tbody tr')).toHaveCount(5);
  await expect(table.getByRole('columnheader', { name: 'GB', exact: true })).toBeVisible();
  await table.getByRole('link').first().click();
  const batter = page.getByRole('region', { name: 'Batting order' }).getByRole('link').first();
  const player = await batter.innerText();
  await batter.click();
  await expect(page.getByRole('heading', { name: player, exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Batting' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Player traits' })).toContainText(/Risk appetite\s*\d+\/10 · (Cautious|Balanced|Aggressive)/);
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').last().click();
  await expect(page.getByRole('region', { name: 'Last five results' }).getByRole('link', { name: /^[WL] / }).first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole('link', { name: 'Full team schedule' }).click();
  await expect(page).toHaveURL(/\/league\/schedule\?team=/);
  await page.getByRole('tab', { name: 'Upcoming' }).click();
  await expect(page.locator('.slate-matchup')).toHaveCount(3);
  await page.getByRole('link', { name: 'Next page' }).click();
  await expect(page).toHaveURL(/\/league\/schedule\?view=upcoming&page=2&team=/);
  await expect(page.getByRole('region', { name: 'Slate 6 of 6' }).locator('.slate-matchup')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Past' }).click();
  await expect(page.getByRole('region', { name: 'Slate 1 of 6' }).locator('.slate-matchup')).toHaveCount(1);
  await page.getByRole('link', { name: 'Leaders' }).click();
  await expect(page.getByRole('table', { name: 'Home runs' }).getByRole('link').first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Home runs' }).getByRole('columnheader', { name: 'POS' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Home runs' }).locator('tbody tr').first().locator('td').first()).toHaveText(/^(C|\dB|SS|LF|CF|RF|DH)$/);
  await expect(page.getByRole('table', { name: 'Batting average' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'On-base percentage' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'On-base plus slugging' })).toBeVisible();
  await page.getByRole('tab', { name: 'Pitching' }).click();
  await expect(page.getByRole('table', { name: 'Home runs' })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Walks and hits per inning pitched' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Earned run average' })).toBeVisible();
});
