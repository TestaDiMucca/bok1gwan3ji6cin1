import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague, provisionStandaloneLeague } from '#server/baseball/league/repository';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { saveCandidates } from '#server/baseball/records/store';

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-statistics-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short', mode: 'real-time', openingDate: '2099-01-01' });
  const teams = db
    .prepare('SELECT team_id FROM season_clubs ORDER BY team_id LIMIT 2')
    .all()
    .map((r) => String(r.team_id));
  for (const team of teams)
    db.prepare(
      "INSERT INTO stats_team_totals VALUES('continental-1','regular',?,10,?,?, '{}','{}')",
    ).run(
      team,
      JSON.stringify({ g: 10, hr: 30, pa: 400, ab: 350, h: 90, tb: 150 }),
      JSON.stringify({ g: 10, outs: 270, er: 30, so: 90 }),
    );
  for (let i = 0; i < 32; i++) {
    const id = `stats-person-${i}`,
      name = `Statistics Player ${String(i).padStart(2, '0')}`;
    db.prepare("INSERT INTO players(id,role,player) VALUES(?,'batter',?)").run(
      id,
      JSON.stringify({ id, name, position: 'SS', secondaryPositions: ['2B'] }),
    );
    db.prepare(
      "INSERT INTO stats_player_totals VALUES('continental-1','regular',?,?,?,?, '{}','{}')",
    ).run(
      teams[i % 2],
      id,
      JSON.stringify({ g: 2, pa: i < 4 ? 32 : i < 8 ? 0 : 4, ab: 4, h: 2, hr: i, rbi: 2, tb: 4 }),
      JSON.stringify({ g: i % 3 === 0 ? 1 : 0, outs: i % 3 === 0 ? 30 : 0, so: i, er: 1 }),
    );
    db.prepare("INSERT INTO stats_positions VALUES('continental-1','regular',?,?,?)").run(
      teams[i % 2],
      id,
      i % 3 === 0 ? 'P' : 'RF',
    );
  }
  db.exec(
    "UPDATE stats_progress SET ready=1; INSERT INTO scrub_settings(singleton,enabled,daily_time,time_zone,effective_from) VALUES(1,0,'18:00','UTC',0)",
  );
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  return {
    db,
    url,
    teams,
    close: async () => {
      app.server.closeAllConnections();
      await app.close();
      db.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test('records switch tiers and hide single-count most records', async ({ page }) => {
  const world = await fixture();
  try {
    const game = world.db
      .prepare(
        `SELECT g.id, a.name AS away, h.name AS home FROM scheduled_games g
         JOIN teams a ON a.id=g.away_team_id JOIN teams h ON h.id=g.home_team_id LIMIT 1`,
      )
      .get()!;
    inTransaction(world.db, () =>
      saveCandidates(world.db, [
        {
          tier: 'sun',
          phase: 'regular',
          kind: 'hittingStreak',
          key: 'sun',
          type: 'player',
          subject: 'stats-person-0',
          league: 'continental',
          value: 3,
        },
        {
          tier: 'sun',
          phase: 'regular',
          kind: 'hits',
          key: 'one',
          type: 'player',
          subject: 'stats-person-0',
          league: 'continental',
          value: 1,
        },
        {
          tier: 'sun',
          phase: 'regular',
          kind: 'gameRuns',
          key: 'game',
          type: 'game',
          subject: String(game.id),
          league: 'continental',
          value: 12,
        },
        {
          tier: 'earth',
          phase: 'regular',
          kind: 'teamWins',
          key: 'earth',
          type: 'team',
          subject: world.teams[0],
          league: 'continental',
          value: 12,
        },
      ]),
    );
    await page.goto(`${world.url}/worlds/default/stats?view=records`);
    await expect(page.getByRole('heading', { name: 'Player career records' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Game records' })).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Player career records' }).getByRole('columnheader', {
        name: 'Record holder',
      }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: `${String(game.away)} @ ${String(game.home)}` }),
    ).toHaveAttribute('href', new RegExp(`/games/${String(game.id)}$`));
    await expect(page.getByRole('link', { name: 'Statistics Player 00' })).toHaveAttribute(
      'href',
      /player\/stats-person-0/,
    );
    await expect(page.getByRole('row', { name: /Most hits/ })).toHaveCount(0);
    await page.getByLabel('League tier').selectOption('earth');
    await expect(page.getByRole('row', { name: /Most wins/ })).toContainText('12');
    await page.getByLabel('Competition').selectOption('postseason');
    await expect(page.getByText('No records are available for this selection.')).toBeVisible();
  } finally {
    await world.close();
  }
});

test('world statistics keep independent player columns, URL filters, qualification and bounded pages', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/stats`);
    await expect(page.getByRole('link', { name: 'Stats', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const table = page.getByRole('table', { name: 'Player Hitting', exact: true });
    await expect(table.locator('tbody tr')).toHaveCount(25);
    await expect(table.locator('tbody tr').first()).toContainText('Statistics Player 31');
    await expect(table.locator('tbody tr').first().locator('.stats-player-position')).toHaveText(
      'SS',
    );
    const previousPage = page.getByRole('button', { name: 'Previous', exact: true });
    await expect(previousPage).toHaveClass(/ui-control/);
    expect(
      await previousPage.evaluate((button) => getComputedStyle(button).backgroundColor),
    ).not.toBe('rgba(0, 0, 0, 0)');
    const extra = page.getByRole('switch', { name: 'Extra stats' });
    await extra.click();
    await expect(table.getByRole('button', { name: 'Sort by Left on base' })).toBeVisible();
    await expect(
      table.getByRole('button', {
        name: 'Sort by Batting average with runners in scoring position',
      }),
    ).toBeVisible();
    await extra.click();
    const hideNoStats = page.getByRole('switch', { name: 'Hide no stats', exact: true });
    await hideNoStats.click();
    await expect(hideNoStats).toBeChecked();
    await expect(table.locator('tbody tr')).toHaveCount(25);
    await expect(page).toHaveURL(/hideNoStats=true/);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(table.locator('tbody tr')).toHaveCount(3);
    await hideNoStats.click();
    await expect(hideNoStats).not.toBeChecked();
    await expect(table.locator('tbody tr')).toHaveCount(25);
    await expect(page).not.toHaveURL(/hideNoStats=true/);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(table.locator('tbody tr')).toHaveCount(7);
    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await table.getByRole('link', { name: 'Statistics Player 31', exact: true }).hover();
    await expect(page.locator('.player-preview-tooltip .player-summary-positions')).toHaveText(
      'SS / 2B',
    );
    await expect(page.locator('.player-preview-tooltip .player-team-name')).not.toBeEmpty();
    await page.mouse.move(0, 0);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(table.locator('tbody tr')).toHaveCount(7);
    await page.reload();
    await expect(table.locator('tbody tr')).toHaveCount(7);
    await page.getByRole('combobox', { name: 'Rows per page', exact: true }).selectOption('50');
    await expect(table.locator('tbody tr')).toHaveCount(32);
    await page.getByRole('tab', { name: 'Pitching', exact: true }).click();
    const pitching = page.getByRole('table', { name: 'Player Pitching', exact: true });
    await expect(pitching.locator('tbody tr')).toHaveCount(32);
    await extra.click();
    await expect(pitching.getByRole('button', { name: 'Sort by Games finished' })).toBeVisible();
    await expect(pitching.getByRole('button', { name: 'Sort by Shutouts' })).toBeVisible();
    await expect(pitching.getByRole('button', { name: 'Sort by No-hitters' })).toBeVisible();
    await expect(pitching.getByRole('button', { name: 'Sort by Perfect games' })).toBeVisible();
    await extra.click();
    await page.getByRole('switch', { name: 'Hide no stats', exact: true }).click();
    await expect(pitching.locator('tbody tr')).toHaveCount(11);
    await page.getByRole('switch', { name: 'Hide no stats', exact: true }).click();
    await expect(pitching.locator('tbody tr')).toHaveCount(32);
    await page.getByRole('button', { name: 'Sort by Earned run average', exact: true }).click();
    await expect(page.getByRole('button', { name: 'All', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(pitching.locator('tbody tr')).toHaveCount(32);
    await page.getByRole('button', { name: 'Qualified', exact: true }).click();
    await expect(pitching.locator('tbody tr')).toHaveCount(11);
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await page.getByRole('button', { name: 'Positions played', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'P', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'RF', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(pitching.locator('tbody tr')).toHaveCount(32);
    await page.getByRole('button', { name: 'Positions played', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'RF', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(pitching.locator('tbody tr')).toHaveCount(11);
    await page.getByRole('tab', { name: 'Hitting', exact: true }).click();
    await expect(table.locator('tbody tr')).toHaveCount(11);
    await page.getByRole('tab', { name: 'Team', exact: true }).click();
    await expect(
      page.getByRole('table', { name: 'Team Hitting', exact: true }).locator('tbody tr'),
    ).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Positions played', exact: true })).toHaveCount(
      0,
    );
    await page.getByRole('tab', { name: 'Player', exact: true }).click();
    await expect(table.locator('tbody tr')).toHaveCount(11);
    await page.getByRole('button', { name: 'Reset filters', exact: true }).click();
    await expect(table.locator('tbody tr')).toHaveCount(25);
    await page.getByRole('combobox', { name: 'Team', exact: true }).selectOption(world.teams[0]);
    await expect(table.locator('tbody tr')).toHaveCount(16);
    await page.goBack();
    await expect(table.locator('tbody tr')).toHaveCount(25);
    const sort = page.getByRole('button', { name: 'Sort by Home runs', exact: true });
    await sort.focus();
    await page.keyboard.press('Enter');
    await expect(sort.locator('..')).toHaveAttribute('aria-sort', 'ascending');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await expect(page.locator('.stats-table-scroll')).toBeVisible();
    await page
      .getByRole('combobox', { name: 'Competition', exact: true })
      .selectOption('postseason');
    await expect(page.getByRole('status')).toContainText('No recorded participants');
  } finally {
    await page.close();
    await world.close();
  }
});

test('stats API rejects invalid queries and exposes preparing state without leaking another world', async ({
  request,
}) => {
  const world = await fixture();
  try {
    expect((await request.get(`${world.url}/api/stats?limit=1000`)).status()).toBe(400);
    expect((await request.get(`${world.url}/api/stats?sort=unknown`)).status()).toBe(400);
    const valid = await request.get(`${world.url}/api/worlds/default/stats?limit=25`);
    expect(valid.status()).toBe(200);
    expect((await valid.json()).rows).toHaveLength(25);
    world.db.exec('UPDATE stats_progress SET ready=0');
    expect(await (await request.get(`${world.url}/api/stats`)).json()).toMatchObject({
      status: 'preparing',
      rows: [],
    });
    expect(
      (
        await request.get(`${world.url}/api/worlds/00000000-0000-4000-8000-000000000000/stats`)
      ).status(),
    ).toBe(404);
  } finally {
    await world.close();
  }
});

test('compact filters keep league-specific scope valid without qualification help', async ({
  page,
}) => {
  const world = await fixture();
  try {
    provisionStandaloneLeague(world.db, {
      league: 'coastal',
      seed: 82,
      preset: 'short',
      mode: 'real-time',
      openingDate: '2099-01-01',
    });
    world.db.exec(`INSERT INTO seasons(id,league_id,number,seed,preset,rules,tuning_profile)
      SELECT 'coastal-2',league_id,2,seed,preset,rules,tuning_profile FROM seasons WHERE id='coastal-1';
      INSERT INTO season_divisions SELECT 'coastal-2',division_id,name,ordinal FROM season_divisions WHERE season_id='coastal-1';
      INSERT INTO season_clubs SELECT 'coastal-2',division_id,team_id,ordinal,time_zone FROM season_clubs WHERE season_id='coastal-1';
      UPDATE leagues SET name='Alpha' WHERE id='continental';
      UPDATE leagues SET name='Zulu' WHERE id='coastal';`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${world.url}/stats`);
    const league = page.getByRole('combobox', { name: 'League', exact: true });
    const season = page.getByRole('combobox', { name: 'Season', exact: true });
    const team = page.getByRole('combobox', { name: 'Team', exact: true });
    await expect(league).toHaveValue('coastal');
    await expect(league.locator('option').first()).toHaveAttribute('value', 'coastal');
    await expect(season).toHaveValue('2');
    await expect(page.getByRole('status')).toContainText('No recorded participants');
    await page.goto(`${world.url}/stats?league=continental&season=1&team=${world.teams[0]}`);
    await expect(league).toHaveValue('continental');
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(16);
    await expect(league).toHaveAttribute('required', '');
    await expect(league.locator('option[value=""]')).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Team', exact: true })).toHaveCount(0);
    await league.selectOption('coastal');
    await expect(season).toHaveValue('2');
    await expect(season.locator('option')).toHaveCount(2);
    await expect(team).toHaveValue('');
    await expect(team.locator(`option[value="${world.teams[0]}"]`)).toHaveCount(0);
    await expect(page.getByRole('status')).toContainText('No recorded participants');
    await league.selectOption('continental');
    await expect(season).toHaveValue('1');
    await expect(season.locator('option')).toHaveCount(1);
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(25);
    await expect(page.getByRole('columnheader', { name: 'Team', exact: true })).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'Team / League / Season', exact: true }),
    ).toHaveCount(0);
    await expect(page.locator('.stats-affiliations').first()).not.toContainText('Baseball League');
    const qualified = page.getByRole('button', { name: 'Qualified', exact: true });
    await qualified.hover();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.mouse.move(0, 0);
    await page.getByRole('button', { name: 'All', exact: true }).focus();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Pitching', exact: true }).click();
    await qualified.hover();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Hitting', exact: true }).click();
    await expect(page.locator('.tab-block-underline > .tab-block-options')).toHaveCount(1);
    await expect(page.locator('.tab-block-subtle > .tab-block-options')).toHaveCount(1);
    await expect(page.locator('.stats-filters > .ui-filter-bar')).toHaveCount(2);
    await expect(page.locator('.stats-filters > .ui-filter-bar').nth(1)).toContainText(
      'Hide no stats',
    );
    const playerTab = page.getByRole('tab', { name: 'Player', exact: true });
    const hittingTab = page.getByRole('tab', { name: 'Hitting', exact: true });
    expect((await playerTab.boundingBox())!.y).toBeLessThan(
      (await page.locator('.stats-filters').boundingBox())!.y,
    );
    expect(
      await hittingTab.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
    ).toBeLessThan(await playerTab.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)));
    const timeframe = page.getByRole('combobox', { name: 'Timeframe', exact: true });
    await timeframe.selectOption('career');
    await expect(league).toHaveValue('');
    await expect(league.locator('option[value=""]')).toHaveText('All leagues');
    await expect(season).toBeDisabled();
    await expect(season.locator('option:checked')).toHaveText('All seasons');
    await expect(page.getByRole('columnheader', { name: 'Teams', exact: true })).toBeVisible();
    const affiliation = page.locator('.stats-affiliations').first();
    await expect(affiliation.locator('.stats-league-mark')).toHaveCount(1);
    await expect(affiliation.locator('.stats-affiliation > a').last()).not.toHaveText('');
    await expect(
      page
        .locator('.stats-filters > .ui-filter-bar')
        .nth(1)
        .getByRole('switch', { name: 'Extra stats' }),
    ).toBeVisible();
    await expect(team).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Qualified', exact: true })).toHaveCount(0);
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(25);
    await page.reload();
    await expect(timeframe).toHaveValue('career');
    await expect(season).toBeDisabled();
    await page.getByRole('tab', { name: 'Team', exact: true }).click();
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2);
    await league.selectOption('coastal');
    await expect(page.getByRole('status')).toContainText('No recorded participants');
    await league.selectOption('continental');
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(2);
    await timeframe.selectOption('season');
    await expect(league).toHaveValue('continental');
    await expect(season).toBeEnabled();
    await expect(team).toBeEnabled();
    await page.getByRole('tab', { name: 'Player', exact: true }).click();
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(25);

    await page.screenshot({
      path: join(tmpdir(), 'baseball-statistics-compact-wide.png'),
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.screenshot({
      path: join(tmpdir(), 'baseball-statistics-compact-narrow.png'),
      fullPage: true,
    });
  } finally {
    await page.close();
    await world.close();
  }
});

test('stats use the standard page width and keep player/team names pinned during local scrolling', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${world.url}/players`);
    await expect(page.getByRole('heading', { name: 'Players', exact: true })).toBeVisible();
    const standard = (await page.locator('main').boundingBox())!;
    await page.goto(`${world.url}/stats`);
    await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(25);
    const pagination = page.locator('.ui-pagination');
    const pageControls = page.locator('.ui-pagination-controls');
    const pageSize = page.locator('.ui-pagination-trailing');
    const paginationBox = (await pagination.boundingBox())!;
    const controlsBox = (await pageControls.boundingBox())!;
    const pageSizeBox = (await pageSize.boundingBox())!;
    expect(controlsBox.x + controlsBox.width / 2).toBeCloseTo(
      paginationBox.x + paginationBox.width / 2,
      0,
    );
    expect(pageSizeBox.x + pageSizeBox.width).toBeCloseTo(paginationBox.x + paginationBox.width, 0);
    expect(controlsBox.y + controlsBox.height / 2).toBeCloseTo(
      pageSizeBox.y + pageSizeBox.height / 2,
      0,
    );
    const stats = (await page.locator('main').boundingBox())!;
    expect(stats.x).toBeCloseTo(standard.x, 1);
    expect(stats.width).toBeCloseTo(standard.width, 1);
    await page.setViewportSize({ width: 390, height: 844 });
    const region = page.getByRole('region', { name: 'Scrollable statistics', exact: true });
    expect(await region.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await region.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await region.evaluate((el) => {
      el.scrollLeft = 250;
    });
    const name = page.getByRole('table').locator('tbody th[scope="row"]').first();
    const header = page.getByRole('columnheader', { name: 'Player', exact: true });
    await expect(name).toHaveCSS('position', 'sticky');
    const edge = (await region.boundingBox())!.x;
    expect((await name.boundingBox())!.x).toBeCloseTo(edge, 0);
    expect((await header.boundingBox())!.x).toBeCloseTo(edge, 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.screenshot({
      path: join(tmpdir(), 'baseball-statistics-sticky-player.png'),
      fullPage: true,
    });
    await page.getByRole('tab', { name: 'Team', exact: true }).click();
    await expect(
      page.getByRole('table', { name: 'Team Hitting', exact: true }).locator('tbody tr'),
    ).toHaveCount(2);
    await region.evaluate((el) => {
      el.scrollLeft = 250;
    });
    const teamName = page.getByRole('table').locator('tbody th[scope="row"]').first();
    expect((await teamName.boundingBox())!.x).toBeCloseTo((await region.boundingBox())!.x, 0);
    await page.screenshot({
      path: join(tmpdir(), 'baseball-statistics-sticky-team.png'),
      fullPage: true,
    });
  } finally {
    await page.close();
    await world.close();
  }
});

test('player extra stats switch follows the career tabs', async ({ page }) => {
  const world = await fixture();
  try {
    await page.route('**/api/worlds/default/players/stats-person-0', async (route) => {
      const response = await route.fetch();
      const player = await response.json();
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
      const totals = { batting, pitching: null, fielding: [], fieldingAvailability: 'unavailable' };
      await route.fulfill({
        response,
        json: {
          ...player,
          career: {
            id: player.id,
            name: player.name,
            position: 'SS',
            biography: {},
            seasons: [
              {
                seasonId: 'continental-1',
                season: { number: 1, name: 'First', abbreviation: 'F' },
                team: { id: world.teams[0], name: 'Club', abbreviation: 'CLB' },
                phase: 'regular',
                ...totals,
              },
            ],
            totals: { regular: totals, postseason: { ...totals, batting: null } },
          },
        },
      });
    });
    await page.goto(`${world.url}/worlds/default/players/stats-person-0`);
    const toggle = page.getByRole('switch', { name: 'Extra stats' });
    await expect(toggle).toBeVisible();
    expect(
      await toggle.evaluate((element) =>
        Boolean(element.previousElementSibling?.matches('[role=tablist]')),
      ),
    ).toBe(true);
    await toggle.click();
    await expect(
      page.getByRole('table', { name: 'Batting' }).getByRole('columnheader', { name: 'LOB' }),
    ).toBeVisible();
  } finally {
    await world.close();
  }
});
