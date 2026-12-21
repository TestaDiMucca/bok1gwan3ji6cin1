import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import type { LeagueGameScore, LeagueTeamSummary } from '#models/league/league';
import type { PlayoffBracket, PlayoffSeed } from '#models/league/playoffs';
import type { TournamentUpdate } from '#models/tournament';

const clubs: readonly LeagueTeamSummary[] = [
  'Breakwater Gulls',
  'Ironwood Foxes',
  'Limestone Oaks',
  'Cedar Point Owls',
].map((name, index) => ({
  id: `playoff-club-${index}`,
  name,
  location: 'Playoff fixture',
  abbreviation: ['BRK', 'IRN', 'LIM', 'CED'][index],
}));
const seeds: readonly PlayoffSeed[] = clubs.map((team, index) => ({
  team,
  seed: index + 1,
  berth: index < 2 ? 'division' : 'wildCard',
  tiebreak: index === 0 ? 'headToHead' : undefined,
}));
const finalScore: LeagueGameScore = {
  state: 'final',
  inning: 9,
  batting: 'home',
  away: { innings: [0], runs: 0, hits: 4, errors: 0 },
  home: { innings: [2], runs: 2, hits: 6, errors: 0 },
};
const bracket: PlayoffBracket = {
  seeds,
  champion: clubs[0],
  series: [
    {
      id: 'semifinal-1',
      round: 'semifinal',
      bestOf: 3,
      higher: seeds[0],
      lower: seeds[3],
      wins: { higher: 2, lower: 0 },
      winner: seeds[0],
      games: [
        {
          id: 'browser-playoff-game',
          seriesId: 'semifinal-1',
          gameNumber: 1,
          slate: 7,
          away: clubs[3],
          home: clubs[0],
          status: finalScore,
        },
      ],
    },
    {
      id: 'semifinal-2',
      round: 'semifinal',
      bestOf: 3,
      higher: seeds[1],
      lower: seeds[2],
      wins: { higher: 2, lower: 1 },
      winner: seeds[1],
      games: [],
    },
    {
      id: 'final',
      round: 'final',
      bestOf: 5,
      higher: seeds[0],
      lower: seeds[1],
      wins: { higher: 3, lower: 1 },
      winner: seeds[0],
      games: [],
    },
  ],
};

test('centers later bracket rounds between their feeder series', async ({ page }) => {
  const quarters = Array.from({ length: 4 }, (_, index) => ({
    id: `quarterfinal-${index + 1}`,
    round: 'quarterfinal' as const,
    bestOf: 3,
    higher: seeds[index],
    lower: seeds[3 - index],
    wins: { higher: 0, lower: 0 },
    games: [],
  }));
  const expanded: PlayoffBracket = { ...bracket, series: [...quarters, ...bracket.series] };
  await page.route('**/api/league/playoffs', (route) => route.fulfill({ json: expanded }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/league/playoffs');
  const center = async (name: string) => {
    const card = page.getByRole('article', { name, exact: true });
    await expect(card).toBeVisible();
    const box = (await card.boundingBox())!;
    return box.y + box.height / 2;
  };
  const first = await center('Quarterfinal 1');
  const second = await center('Quarterfinal 2');
  const third = await center('Quarterfinal 3');
  const fourth = await center('Quarterfinal 4');
  const semifinalOne = await center('Semifinal 1');
  const semifinalTwo = await center('Semifinal 2');
  const final = await center('Final');
  expect(Math.abs(semifinalOne - (first + second) / 2)).toBeLessThan(12);
  expect(Math.abs(semifinalTwo - (third + fourth) / 2)).toBeLessThan(12);
  expect(Math.abs(final - (semifinalOne + semifinalTwo) / 2)).toBeLessThan(12);
});

test('the league bracket reveals seeds, series scores and playoff game navigation', async ({
  page,
}) => {
  let published = false;
  await page.route('**/api/league/playoffs', (route) =>
    route.fulfill({ json: published ? bracket : null }),
  );
  await page.route('**/api/league/games/browser-playoff-game*', (route) =>
    route.fulfill({
      json: {
        snapshot: null,
        phase: 'postseason',
        cursor: 0,
        events: [],
      },
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/league/playoffs');
  await expect(
    page
      .getByRole('navigation', { name: 'League', exact: true })
      .getByRole('link', { name: 'Playoffs' }),
  ).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Playoffs', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText('The bracket will be set after the regular season.')).toBeVisible();
  published = true;
  const first = page.getByRole('article', { name: 'Semifinal 1' });
  await expect(first.getByText('Tiebreak · Head-to-head record', { exact: true })).toBeVisible();
  await expect(first.getByText('2 series wins', { exact: true })).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Champion', exact: true })).toContainText(
    'Breakwater Gulls',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  const firstGame = first.getByRole('link', { name: /Game 1 · .* · Final/ });
  await firstGame.press('Enter');
  await expect(page).toHaveURL('/league/games/browser-playoff-game');
  await expect(page.getByText('Waiting for first pitch.')).toBeVisible();
  const trail = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(trail.getByRole('link', { name: 'Playoffs' })).toHaveAttribute(
    'href',
    '/league/schedule?panel=playoffs',
  );
  await expect(trail.getByRole('link', { name: 'Schedule' })).toHaveCount(0);
});

test('spectators can start the exhibition tournament and open a bracket game', async ({ page }) => {
  await page.goto('/exhibition');
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Exhibition' }).hover();
  await page.getByRole('menuitem', { name: 'Tournament', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Exhibition tournament' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Semifinals' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start tournament' })).toBeEnabled();
  await page.getByRole('button', { name: 'Start tournament' }).click();
  const gameLink = page
    .getByRole('region', { name: 'Semifinals' })
    .getByRole('link', { name: /^Game 1 ·/ })
    .first();
  await expect(gameLink).toBeVisible();
  const href = await gameLink.getAttribute('href');
  expect(href).toMatch(/^\/exhibition\/tournament\/games\//);
  await gameLink.click();
  await expect(page).toHaveURL(href!);
  await expect(page.getByLabel('Latest pitch')).toContainText('mph', { timeout: 15_000 });
  await expect(
    page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Exhibition tournament' }),
  ).toHaveAttribute('href', '/exhibition/tournament');
});

test('tournament seeds can be chosen in the bracket and reset after completion', async ({
  page,
}) => {
  const options = clubs.map(({ id, name }) => ({
    id,
    name,
    designatedHitter: true,
    pitchersBat: true,
  }));
  let selected = [clubs[0].id, clubs[1].id];
  let state: TournamentUpdate['state'] = 'waiting';
  const response = (): TournamentUpdate => {
    const entries = selected.map((id, index) => ({
      team: clubs.find((club) => club.id === id)!,
      seed: index + 1,
      berth: 'exhibition' as const,
    }));
    return {
      state,
      teams: 2,
      options,
      selected,
      bracket: {
        seeds: entries,
        series: [
          {
            id: 'final',
            round: 'final',
            bestOf: 3,
            higher: entries[0],
            lower: entries[1],
            wins: { higher: 0, lower: 0 },
            games: [],
          },
        ],
      },
    };
  };
  await page.route('**/api/exhibition/tournament**', async (route) => {
    const request = route.request();
    if (request.url().endsWith('/selection')) selected = request.postDataJSON().selected;
    if (request.url().endsWith('/start')) state = 'complete';
    if (request.url().endsWith('/reset')) state = 'waiting';
    await route.fulfill({ json: response() });
  });
  await page.goto('/exhibition/tournament');
  const first = page.getByRole('combobox', { name: 'Team for seed 1' });
  const second = page.getByRole('combobox', { name: 'Team for seed 2' });
  await expect(first).toHaveValue(clubs[0].id);
  await first.selectOption(clubs[1].id);
  await expect(first).toHaveValue(clubs[1].id);
  await expect(second).toHaveValue(clubs[0].id);
  await first.selectOption(clubs[2].id);
  await expect(first).toHaveValue(clubs[2].id);
  await expect(second).toHaveValue(clubs[0].id);
  await page.getByRole('button', { name: 'Start tournament' }).click();
  await expect(first).toHaveCount(0);
  await page.getByRole('button', { name: 'New tournament' }).click();
  await expect(page.getByRole('combobox', { name: 'Team for seed 1' })).toBeVisible();
});

test('selects world teams and completes and resets a real tournament', async ({ page }) => {
  test.setTimeout(60_000);
  const directory = resolve('tests/browser', `.world-tournament-${randomUUID()}`);
  const db = openLeagueDatabase(directory);
  initializeLeague(db, {
    seed: 81,
    preset: 'short',
    mode: 'real-time',
    openingDate: '2099-01-01',
  });
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    exhibitionPitchMs: 0,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    await page.goto(`${url}/exhibition/tournament`);
    await page.getByRole('combobox', { name: 'Teams', exact: true }).selectOption('2');
    const first = page.getByRole('combobox', { name: 'Team for seed 1' });
    const second = page.getByRole('combobox', { name: 'Team for seed 2' });
    await expect(first).toBeEnabled();
    const other = await second.inputValue();
    await first.selectOption(other);
    await expect(first).toHaveValue(other);
    await expect(second).not.toHaveValue(other);
    await page.getByRole('button', { name: 'Start tournament' }).click();
    await expect(page.getByRole('button', { name: 'New tournament' })).toBeVisible({
      timeout: 45_000,
    });
    await page.getByRole('button', { name: 'New tournament' }).click();
    await expect(page.getByRole('combobox', { name: 'Team for seed 1' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Start tournament' })).toBeEnabled();
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('standings reveal playoff seeds without replacing games behind', async ({ page }) => {
  await page.route('**/api/league/standings', (route) =>
    route.fulfill({
      json: [
        {
          id: 'fixture',
          name: 'Fixture division',
          clubs: [
            {
              team: clubs[0],
              wins: 5,
              losses: 1,
              percentage: 5 / 6,
              gamesBack: 0,
              runsFor: 14,
              runsAgainst: 8,
              playoffSeed: { seed: 1, berth: 'division', tiebreak: 'headToHead' },
            },
            {
              team: clubs[1],
              wins: 1,
              losses: 5,
              percentage: 1 / 6,
              gamesBack: 4,
              runsFor: 8,
              runsAgainst: 14,
            },
          ],
        },
      ],
    }),
  );
  await page.route('**/team-form**', (route) =>
    route.fulfill({
      json: [
        {
          teamId: clubs[0].id,
          wins: 5,
          losses: 1,
          lastTen: { wins: 5, losses: 1 },
          streak: { winning: true, games: 2 },
          runDifferential: 6,
        },
      ],
    }),
  );
  await page.goto('/league/standings');
  const table = page.getByRole('table', { name: 'Fixture division' });
  await expect(table.getByRole('columnheader', { name: 'GB', exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'L10', exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'STRK', exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Seed', exact: true })).toBeVisible();
  await expect(table.getByRole('row').nth(1).getByRole('cell').nth(4)).toHaveText('5–1');
  await expect(table.getByRole('row').nth(1).getByRole('cell').nth(5)).toHaveText('W2');
  await expect(table.getByRole('link', { name: /Seed 1 · Division winner/ })).toHaveAttribute(
    'href',
    '/league/schedule?panel=playoffs',
  );
  await expect(table.getByRole('row').last().getByRole('cell').last()).toHaveText('–');
});

for (const width of [390, 1280]) {
  test(`three-division standings show the wildcard race at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const fixtureClubs = [...clubs, { ...clubs[0], id: 'fifth', name: 'Fifth Club' }];
    const standing = (index: number, seed: number, berth: 'division' | 'wildCard') => ({
      team: fixtureClubs[index],
      wins: 6 - index,
      losses: index,
      percentage: (6 - index) / 6,
      gamesBack: 0,
      runsFor: 12,
      runsAgainst: 6,
      playoffRace: { seed, berth },
    });
    await page.route('**/api/league/standings', (route) =>
      route.fulfill({
        json: [
          {
            id: 'a',
            name: 'East',
            clubs: [standing(0, 1, 'division'), standing(3, 4, 'wildCard')],
          },
          {
            id: 'b',
            name: 'Central',
            clubs: [standing(1, 2, 'division'), standing(4, 5, 'wildCard')],
          },
          { id: 'c', name: 'West', clubs: [standing(2, 3, 'division')] },
        ],
      }),
    );
    await page.route('**/team-form**', (route) => route.fulfill({ json: [] }));
    await page.goto('/league/standings');
    const tabs = page.getByRole('tablist', { name: 'Standings view' });
    await expect(page.getByRole('table', { name: 'East' })).toBeVisible();
    await tabs.getByRole('tab', { name: 'Division' }).focus();
    await page.keyboard.press('ArrowRight');
    const leaders = page.getByRole('table', { name: 'Division leaders' });
    const race = page.getByRole('table', { name: 'Wild card race (1 spot)' });
    await expect(leaders.getByRole('row')).toHaveCount(4);
    await expect(race.getByRole('row')).toHaveCount(3);
    await expect(race.getByRole('row').nth(1)).toContainText('Cedar Point Owls');
    await expect(race.getByRole('row').nth(2)).toContainText('Fifth Club');
    await expect(race.getByRole('row').nth(1)).toHaveClass(/wild-card-cutoff/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test('a two-team league displays only its championship series', async ({ page }) => {
  const final = { ...bracket.series[2], bestOf: 3 };
  await page.route('**/api/league/playoffs', (route) =>
    route.fulfill({ json: { seeds: seeds.slice(0, 2), series: [final] } }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/league/playoffs');
  await expect(page.getByRole('region', { name: 'Semifinals' })).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Final' })).toContainText('Best of 3');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
