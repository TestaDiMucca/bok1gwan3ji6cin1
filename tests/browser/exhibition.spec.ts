import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exhibitionFixture } from '#fixtures/exhibition';
import { baseCoordinates } from '#helpers/field-layout';
import type { ExhibitionSnapshot, ExhibitionUpdate } from '#models/exhibition';
import type { ExhibitionSetup } from '#models/exhibition-setup';
import type { BattingSide, GamePitchEvent, GamePosition, TeamBoxScore } from '#models/game-result';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { readRenderMetrics, trackRenderMetrics } from './render-metrics.ts';

const fixtureTest = test.extend<{ fixtureUrl: string }>({
  fixtureUrl: async ({ page }, use) => {
    void page;
    const directory = mkdtempSync(join(tmpdir(), 'baseball-fixture-exhibition-'));
    const app = buildApp({
      dataDirectory: directory,
      exhibitionPitchMs: 22,
      webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
    });
    try {
      await use(await app.listen({ host: '127.0.0.1', port: 0 }));
    } finally {
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
});

fixtureTest(
  'starts a fixture exhibition when no world teams are available',
  async ({ page, request, fixtureUrl }) => {
    await page.goto(`${fixtureUrl}/exhibition`);
    await expect(page.getByRole('combobox', { name: 'Away team', exact: true })).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: 'Breakwater Gulls', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.exhibition-matchup-title')).toContainText(
      'Breakwater Gulls @ Ironwood Foxes',
    );
    await expect(
      page.getByRole('table', { name: 'Breakwater Gulls batting order' }).locator('tbody tr'),
    ).toHaveCount(9);
    await page.getByRole('button', { name: 'Start exhibition' }).click();
    const { snapshot } = (await (
      await request.get(`${fixtureUrl}/api/exhibition`)
    ).json()) as ExhibitionUpdate;
    expect(snapshot.away.id).toBe(exhibitionFixture.away.id);
    expect(snapshot.home.id).toBe(exhibitionFixture.home.id);
  },
);

test('configures an isolated exhibition with current world teams', async ({ page, request }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-exhibition-setup-'));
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
    exhibitionPitchMs: 100,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    const setup = (await (
      await request.get(`${url}/api/exhibition/setup`)
    ).json()) as ExhibitionSetup;
    const [away, home] = setup.teams.filter((team) => team.pitchersBat);
    await page.route('**/api/exhibition/preview', (route) => route.fulfill({ status: 503 }));
    await page.goto(`${url}/exhibition`);
    const awayField = page.getByRole('combobox', { name: 'Away team', exact: true });
    const homeField = page.getByRole('combobox', { name: 'Home team', exact: true });
    await expect(awayField).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('Couldn’t load the starting lineups.');
    await expect(page.getByRole('button', { name: 'Start exhibition' })).toBeDisabled();
    await page.unroute('**/api/exhibition/preview');
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('button', { name: 'Start exhibition' })).toBeEnabled();
    const bars = page.locator('.exhibition-controls .ui-filter-bar');
    await expect(bars).toHaveCount(2);
    await expect(bars.nth(0).getByRole('combobox')).toHaveCount(2);
    await expect(bars.nth(1).getByRole('combobox')).toHaveCount(3);
    const awayBounds = await awayField.boundingBox();
    const homeBounds = await homeField.boundingBox();
    const modifierBounds = await page
      .getByRole('combobox', { name: 'Game modifier' })
      .boundingBox();
    expect(awayBounds?.y).toBe(homeBounds?.y);
    expect(modifierBounds!.y).toBeGreaterThan(awayBounds!.y);
    expect(await awayField.inputValue()).not.toBe(await homeField.inputValue());
    await page
      .getByRole('combobox', { name: 'Designated hitter', exact: true })
      .selectOption('false');
    await awayField.selectOption(away.id === (await homeField.inputValue()) ? home.id : away.id);
    const selectedAway = await awayField.inputValue();
    const selectedHome = setup.teams.find((team) => team.pitchersBat && team.id !== selectedAway)!;
    await homeField.selectOption(selectedHome.id);
    const selectedAwayName = setup.teams.find((team) => team.id === selectedAway)!.name;
    const matchup = page.locator('.exhibition-matchup');
    await expect(matchup.getByRole('heading', { level: 2 })).toHaveText(
      `${selectedAwayName} @ ${selectedHome.name}`,
    );
    await expect(matchup.getByRole('heading', { level: 2 }).locator('svg, img')).toHaveCount(2);
    const awayLineup = matchup.getByRole('table', { name: `${selectedAwayName} batting order` });
    await expect(awayLineup.locator('tbody tr')).toHaveCount(9);
    await expect(awayLineup.getByRole('cell', { name: 'P', exact: true })).toHaveCount(1);
    await expect(matchup.getByText('Starting pitcher')).toHaveCount(2);
    await page
      .getByRole('combobox', { name: 'Game modifier', exact: true })
      .selectOption('blowout');
    await page.getByRole('combobox', { name: 'Regulation innings', exact: true }).selectOption('1');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    const sent = page.waitForRequest(
      (entry) => entry.url().endsWith('/api/exhibition/start') && entry.method() === 'POST',
    );
    await page.getByRole('button', { name: 'Start exhibition' }).focus();
    await page.keyboard.press('Enter');
    expect((await sent).postDataJSON()).toEqual({
      away: selectedAway,
      home: selectedHome.id,
      modifier: 'blowout',
      designatedHitter: false,
      regulationInnings: 1,
    });
    const summary = page.getByRole('region', { name: 'Game details' });
    const live = summary.getByRole('status');
    await expect(live).toHaveText('Live');
    const summaryBounds = await summary.boundingBox();
    const parkBounds = await summary.getByRole('heading', { level: 2 }).boundingBox();
    const liveBounds = await live.boundingBox();
    expect(liveBounds!.width).toBeLessThan(summaryBounds!.width / 3);
    expect(liveBounds!.x).toBeGreaterThan(summaryBounds!.x + summaryBounds!.width / 2);
    expect(
      summaryBounds!.x + summaryBounds!.width - liveBounds!.x - liveBounds!.width,
    ).toBeLessThan(32);
    expect(
      Math.abs(liveBounds!.y + liveBounds!.height / 2 - parkBounds!.y - parkBounds!.height / 2),
    ).toBeLessThan(2);
    await expect(page.getByRole('table', { name: 'Line score' })).toBeVisible();
    const update = (await (await request.get(`${url}/api/exhibition`)).json()) as ExhibitionUpdate;
    expect(update.snapshot).toMatchObject({
      away: { id: selectedAway },
      home: { id: selectedHome.id },
      rules: { designatedHitter: false, regulationInnings: 1 },
    });
    await expect(page.getByRole('link', { name: 'Go to team' })).toHaveAttribute(
      'href',
      `/teams/${selectedAway}`,
    );
    await expect(page.getByRole('table', { name: /^Manager ·/ })).not.toContainText(
      'No manager assigned.',
    );
    await expect(summary.getByRole('status')).toHaveText('Final', { timeout: 30_000 });
    const finalBounds = await summary.getByRole('status').boundingBox();
    const resetBounds = await summary.getByRole('button', { name: 'New exhibition' }).boundingBox();
    expect(
      Math.abs(finalBounds!.y + finalBounds!.height / 2 - resetBounds!.y - resetBounds!.height / 2),
    ).toBeLessThan(2);
    await page.route('**/api/exhibition/reset', (route) => route.fulfill({ status: 503 }));
    await summary.getByRole('button', { name: 'New exhibition' }).click();
    await expect(page.getByText('Couldn’t reset the exhibition. Try again.')).toBeVisible();
    await page.unroute('**/api/exhibition/reset');
    await summary.getByRole('button', { name: 'New exhibition' }).click();
    await expect(page.getByRole('combobox', { name: 'Away team', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start exhibition' })).toBeEnabled();
    await expect(summary.getByRole('button', { name: 'New exhibition' })).toHaveCount(0);
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('shows intentional balls and box-score notes at narrow and wide widths', async ({ page }) => {
  const batter = exhibitionFixture.away.lineup[0];
  const pitch = {
    kind: 'fastball',
    velocity: 90,
    x: 1.6,
    y: 0,
    outcome: 'ball',
    intentional: true,
    countBefore: { balls: 0, strikes: 0 },
  } as const;
  const event: GamePitchEvent = {
    sequence: 1,
    inning: 7,
    batting: 'away',
    batterId: batter.id,
    pitch,
  };
  const score: TeamBoxScore = {
    innings: [],
    runs: 0,
    hits: 0,
    errors: 0,
    fairContacts: 0,
    groundBalls: 0,
    batting: [
      {
        playerId: batter.id,
        atBats: 0,
        runs: 0,
        hits: 0,
        runsBattedIn: 0,
        walks: 1,
        strikeouts: 0,
      },
    ],
    pitching: { outs: 0, hits: 0, runs: 0, walks: 0, strikeouts: 0, pitches: 0 },
    fielding: [
      {
        playerId: batter.id,
        position: 'CF',
        games: 1,
        starts: 1,
        outs: 0,
        putouts: 0,
        assists: 0,
        errors: 1,
        doublePlays: 0,
      },
    ],
    details: {
      scoringVersion: 5,
      batting: {
        [batter.id]: {
          doubles: 0,
          triples: 0,
          homeRuns: 0,
          totalBases: 0,
          intentionalWalks: 1,
          stolenBases: 2,
          caughtStealing: 1,
        },
      },
      pitching: {},
    },
  };
  const boxes = { away: score, home: { ...score, batting: [], details: undefined } };
  const snapshot: ExhibitionSnapshot = {
    ...exhibitionFixture,
    away: {
      ...exhibitionFixture.away,
      primaryColor: '#123456',
      secondaryColor: '#224466',
      jerseyStyle: '1',
    },
    home: {
      ...exhibitionFixture.home,
      primaryColor: '#aa4400',
      secondaryColor: '#224466',
      jerseyStyle: '1',
    },
    status: 'playing',
    boxScore: boxes,
    lineScore: boxes,
    latest: event,
    lastBallInPlay: null,
    recentPlays: [],
    atBat: { batterId: batter.id, pitches: [pitch] },
    position: {
      inning: 7,
      batting: 'away',
      batterId: batter.id,
      outs: 0,
      count: { balls: 1, strikes: 0 },
      bases: [null, null, null],
      runs: { away: 0, home: 0 },
    },
  };
  await page.route('**/api/exhibition*', (route) =>
    route.fulfill({ json: { snapshot, cursor: 1, events: [] } }),
  );
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/exhibition');
    await expect(page.getByRole('link', { name: 'Go to team' })).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Pitches this at-bat' })).toContainText(
      'Intentional Ball',
    );
    const matchup = page.locator('.live-matchup > div');
    await expect(
      matchup.nth(0).locator('[data-asset="jerseys/1.svg"] [data-fill="primary"]').first(),
    ).toHaveCSS('fill', 'rgb(228, 238, 237)');
    await expect(
      matchup.nth(0).locator('[data-asset="caps/1.svg"] [data-fill="primary"]').first(),
    ).toHaveCSS('fill', 'rgb(18, 52, 86)');
    await expect(
      matchup.nth(1).locator('[data-asset="jerseys/1.svg"] [data-fill="primary"]').first(),
    ).toHaveCSS('fill', 'rgb(170, 68, 0)');
    await expect(page.locator('.game-box-notes dt').filter({ hasText: 'IBB' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Baserunning notes' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Fielding notes' })).toBeVisible();
    expect(
      (await page.locator('.game-box-notes:visible h3').allTextContents()).slice(0, 3),
    ).toEqual(['Batting notes', 'Baserunning notes', 'Fielding notes']);
    const baserunning = page.locator('.game-box-notes').filter({
      has: page.getByRole('heading', { name: 'Baserunning notes' }),
    });
    await expect(baserunning.locator('dt')).toHaveText(['SB', 'CS']);
    await expect(
      page
        .locator('.game-box-notes')
        .filter({
          has: page.getByRole('heading', { name: 'Fielding notes' }),
        })
        .locator('dd'),
    ).toHaveText(/Marín \(1\)/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
});

test('the strike zone follows the latest pitch and substitutions announce who left and entered', async ({
  page,
}) => {
  const [outgoing, incoming] = exhibitionFixture.away.lineup;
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
  const batting = 'away' as const;
  const pitch = {
    kind: 'fastball',
    velocity: 92,
    x: 0,
    y: 0,
    outcome: 'foul',
    countBefore: { balls: 2, strikes: 2 },
  } as const;
  const baseEvent = { inning: 1, batting, batterId: outgoing.id, pitch };
  const contact = { x: -0.11, y: 0.47, kind: 'lineDrive', launchAngle: 10 } as const;
  const play = {
    inning: 1,
    batting,
    batterId: outgoing.id,
    outcome: 'single',
    outsRecorded: 0,
    scoredPlayerIds: [],
    pitches: [],
    runners: [],
    defense: [],
  } as const;
  const oldContact = { ...baseEvent, sequence: 2, contact, play: { ...play, contact } };
  const replacement: GamePitchEvent = {
    ...baseEvent,
    sequence: 9,
    batterId: incoming.id,
    substitutions: [
      {
        team: batting,
        outgoingId: outgoing.id,
        incomingId: incoming.id,
        position: 'PH',
        slot: 0,
        reason: 'pinchHit',
      },
    ],
  };
  let showSubstitution = false;
  await page.route('**/api/exhibition*', async (route) => {
    const boxes = { away: empty, home: empty };
    const latest = showSubstitution ? replacement : { ...baseEvent, sequence: 8 };
    const recentPlays = showSubstitution
      ? [
          oldContact,
          { ...baseEvent, sequence: 4, play },
          { ...baseEvent, sequence: 6, play },
          replacement,
        ]
      : [oldContact];
    const snapshot: ExhibitionSnapshot = {
      ...exhibitionFixture,
      status: 'playing',
      boxScore: boxes,
      lineScore: boxes,
      latest,
      lastBallInPlay: oldContact,
      recentPlays,
      atBat: {
        batterId: latest.batterId,
        pitches: showSubstitution
          ? [pitch]
          : [
              ...(['sinker', 'cutter', 'sweeper', 'eephus'] as const).map((kind) => ({
                ...pitch,
                kind,
              })),
              { ...pitch, kind: 'curveball' },
              ...Array(3).fill(pitch),
            ],
      },
      position: {
        inning: 1,
        batting,
        batterId: latest.batterId,
        outs: 0,
        count: pitch.countBefore,
        bases: [null, null, null],
        runs: { away: 0, home: 0 },
      },
    };
    await route.fulfill({
      json: { snapshot, cursor: latest.sequence, events: showSubstitution ? [replacement] : [] },
    });
  });
  await page.goto('/exhibition');
  const history = page.locator('.zone-history');
  await expect(history.getByRole('listitem')).toHaveCount(8);
  for (const name of ['Sinker', 'Cutter', 'Sweeper', 'Eephus', 'Curveball']) {
    await expect(history.getByText(name, { exact: false })).toBeVisible();
  }
  const paths = page.locator('.zone-pitch path');
  expect(await paths.nth(4).getAttribute('d')).not.toBe(await paths.nth(5).getAttribute('d'));
  await expect
    .poll(() =>
      history.evaluate(
        (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
      ),
    )
    .toBeLessThan(2);
  await expect(page.locator('.zone-latest .zone-pitch-marker')).toHaveCSS(
    'animation-name',
    'zone-marker-drop',
  );
  await expect(page.locator('.zone-latest path')).toHaveCSS('animation-name', 'zone-trace-in');
  const result = page.getByRole('region', { name: 'Ball in play', exact: true });
  await expect(result).toHaveAttribute('data-stale', 'false');
  showSubstitution = true;
  const toast = page.getByRole('status', { name: 'Play result on the field' });
  await expect(toast.locator('.ui-toast-muted')).toHaveText(`OUT: ${outgoing.name}`);
  await expect(toast.getByText(`IN: ${incoming.name}`, { exact: true })).toBeVisible();
  await expect(result).toHaveAttribute('data-stale', 'true');
});

test('the field pitch timer starts on an update and does not resync on later polls', async ({
  page,
}) => {
  const batter = exhibitionFixture.away.lineup[0];
  const pitch = {
    kind: 'fastball',
    velocity: 92,
    x: 0,
    y: 0,
    outcome: 'ball',
    countBefore: { balls: 0, strikes: 0 },
  } as const;
  const event: GamePitchEvent = {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: batter.id,
    pitch,
  };
  const score: TeamBoxScore = {
    innings: [],
    runs: 0,
    hits: 0,
    errors: 0,
    fairContacts: 0,
    groundBalls: 0,
    batting: [],
    pitching: { outs: 0, hits: 0, runs: 0, walks: 0, strikeouts: 0, pitches: 0 },
  };
  const snapshot: ExhibitionSnapshot = {
    ...exhibitionFixture,
    status: 'playing',
    boxScore: { away: score, home: score },
    lineScore: { away: score, home: score },
    position: {
      inning: 1,
      batting: 'away',
      batterId: batter.id,
      outs: 0,
      count: { balls: 1, strikes: 0 },
      bases: [null, null, null],
      runs: { away: 0, home: 0 },
    },
    latest: event,
    lastBallInPlay: null,
    recentPlays: [],
    atBat: { batterId: batter.id, pitches: [pitch] },
  };
  let requests = 0;
  await page.route('**/api/exhibition*', (route) =>
    route.fulfill({
      json: {
        snapshot,
        cursor: 1,
        events: [],
        fieldResumeInMs: requests++ === 0 ? 1800 : 300,
      },
    }),
  );
  await page.goto('/exhibition');

  const indicator = page.locator('.pitch-interval');
  await expect(indicator).toHaveAttribute('style', /1800ms/);
  await expect(indicator).toHaveCSS('animation-name', 'pitch-interval-fade-in');
  await expect(indicator.locator('.pitch-interval-progress')).toHaveCSS(
    'animation-name',
    'pitch-interval-countdown',
  );
  await expect.poll(() => requests).toBeGreaterThan(1);
  await expect(indicator).toHaveAttribute('style', /1800ms/);
});

fixtureTest(
  'exhibition playback survives viewers leaving',
  async ({ page, context, request, fixtureUrl }) => {
    await page.goto(`${fixtureUrl}/exhibition`);
    await expect(page).toHaveTitle('The Baseball - 扑棍二千 · Exhibition');
    await expect(
      page.getByRole('heading', { name: 'Breakwater Gulls', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ironwood Foxes', exact: true })).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Breakwater Gulls batting order' }).locator('tbody tr'),
    ).toHaveCount(9);

    const spectator = await context.newPage();
    await spectator.goto(`${fixtureUrl}/exhibition`);
    await expect(spectator.getByRole('button', { name: 'Start exhibition' })).toBeEnabled();

    await page.getByRole('button', { name: 'Start exhibition' }).click();
    await expect(page.locator('.game-controls').getByRole('status')).toHaveText('Live');
    await expect(page.getByRole('region', { name: 'Live score', exact: true })).toBeVisible();
    await expect(spectator.locator('.game-controls').getByRole('status')).toHaveText('Live');
    await expect(page.getByLabel('Latest pitch')).toContainText('mph');
    await expect(page.getByRole('heading', { name: 'Strike zone' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Pitches this at-bat' })).toContainText('mph');
    await expect(
      page.getByRole('img', { name: 'Baseball diamond with fielders and bases' }),
    ).toBeVisible();
    const baseSummary = page.getByRole('region', { name: 'On the field' }).locator('dl');
    await expect(baseSummary).toHaveClass('visually-hidden');
    await expect(baseSummary.locator('dt')).toHaveCount(3);

    const { cursor } = await (await request.get(`${fixtureUrl}/api/exhibition`)).json();
    await page.close();
    await spectator.close();
    await expect
      .poll(async () => (await (await request.get(`${fixtureUrl}/api/exhibition`)).json()).cursor)
      .toBeGreaterThan(cursor);

    const returning = await context.newPage();
    await returning.setViewportSize({ width: 390, height: 844 });
    await returning.emulateMedia({ reducedMotion: 'reduce' });
    await returning.goto(`${fixtureUrl}/exhibition`);
    await expect(returning.getByLabel('Latest pitch')).toContainText('mph');
    const field = returning.getByRole('img', { name: 'Baseball diamond with fielders and bases' });
    const fieldBounds = await field.boundingBox();
    expect(fieldBounds?.width).toBeLessThan(390);
    await expect(returning.locator('.ball-motion')).toBeHidden();
    await expect(field).toBeVisible();
    await expect(returning.locator('.game-controls').getByRole('status')).toHaveText('Final', {
      timeout: 20_000,
    });
    const game = (await (
      await request.get(`${fixtureUrl}/api/exhibition?after=0`)
    ).json()) as ExhibitionUpdate;
    if (game.snapshot.status !== 'final') throw new Error('Expected a completed exhibition.');
    const final = game.snapshot;
    await expect(field).toHaveCSS('filter', 'grayscale(1)');
    await expect(field.locator('.runner:visible')).toHaveCount(0);
    const score = returning.getByRole('table', { name: 'Line score' });
    await expect(score.getByRole('row')).toHaveCount(3);
    await expect(score.getByRole('columnheader', { name: 'R', exact: true })).toBeVisible();
    await expect(score.getByRole('columnheader', { name: 'H', exact: true })).toBeVisible();
    await expect(score.getByRole('columnheader', { name: 'E', exact: true })).toBeVisible();
    await expect(returning.getByText('GB%', { exact: true })).toHaveCount(0);
    await expect(returning.getByRole('heading', { name: 'Batting notes' })).toBeVisible();
    await expect(returning.getByRole('heading', { name: 'Pitching notes' })).toBeVisible();
    await expect(
      score.getByRole('row', { name: /Breakwater Gulls/ }).locator('.total-start'),
    ).toHaveText(String(final.result.away.runs));
    await expect(
      score.getByRole('row', { name: /Ironwood Foxes/ }).locator('.total-start'),
    ).toHaveText(String(final.result.home.runs));
    await expect(score.locator('tbody .total:last-child')).toHaveText([
      String(final.result.away.errors),
      String(final.result.home.errors),
    ]);
    const scoreText = await score.innerText();
    const pitching = returning.getByRole('table', { name: 'Pitching · IRN' });
    await expect(pitching).toBeVisible();
    await expect(pitching.getByRole('columnheader', { name: 'HR', exact: true })).toBeVisible();
    await expect(pitching.getByRole('columnheader', { name: 'ERA', exact: true })).not.toHaveClass(
      'unavailable-stat',
    );
    await expect(
      returning
        .getByRole('table', { name: 'Batting · IRN' })
        .getByRole('columnheader', { name: 'OPS', exact: true }),
    ).toBeVisible();
    await expect(
      returning.getByText('Pitches–strikes', { exact: true }).locator('..'),
    ).toContainText(/\d+–\d+/);
    expect(
      await returning.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await expect(returning.getByRole('heading', { name: 'Play log' })).toBeVisible();
    await expect(
      returning
        .getByRole('region', { name: 'Play log' })
        .getByRole('img', { name: 'Bottom of inning 9' })
        .first(),
    ).toHaveText('BOT 9');
    await returning.locator('.play-log > details[open] .play-list summary').first().click();
    await expect(returning.locator('.pitch-list:visible').first()).toContainText('mph');

    const replay = await context.newPage();
    await replay.goto(`${fixtureUrl}/exhibition`);
    await expect(replay.locator('.game-controls').getByRole('status')).toHaveText('Final');
    await expect(replay.getByRole('table', { name: 'Line score' })).toHaveText(scoreText, {
      useInnerText: true,
    });
    await expect(replay.getByRole('button', { name: 'Start exhibition' })).toHaveCount(0);

    const out = game.events.find(
      (event) =>
        event.contact?.fielder === 'SS' &&
        event.play?.outcome === 'groundout' &&
        event.play.runners.every(({ result }) => result === 'out'),
    );
    const caught = game.events.find(
      (event) =>
        event.batting === 'away' &&
        event.play?.outcome === 'flyout' &&
        event.play.defense[0]?.retires,
    );
    const force = game.events.find(
      (event) =>
        event.play?.outcome === 'fieldersChoice' &&
        event.play.actions?.some(
          (action) => action.type === 'out' && action.kind === 'force' && action.base === 2,
        ),
    );
    const returned = game.events.find(
      (event) =>
        event.play?.outcome === 'single' &&
        event.play.defense.at(-1)?.at.kind === 'point' &&
        !event.play.heldRunnerIds &&
        event.play.outsRecorded === 0,
    );
    const pitch = game.events.find((event) => event.pitch?.outcome === 'calledStrike');
    if (!out || !caught || !force || !returned || !pitch)
      throw new Error('Expected a completed exhibition with defensive plays.');
    let selected = pitch;
    let endHalf = false;
    // Replay recorded actions at known SVG times instead of sampling automatic polling.
    await replay.route('**/api/exhibition', (route) =>
      route.fulfill({
        json: {
          ...game,
          events: [selected],
          snapshot: {
            ...final,
            latest: selected,
            atBat: {
              batterId: selected.batterId,
              pitches: selected.play?.pitches ?? [selected.pitch],
            },
            position: {
              ...final.position,
              outs: 0,
              batting: endHalf ? (selected.batting === 'away' ? 'home' : 'away') : selected.batting,
              inning: selected.inning + Number(endHalf && selected.batting === 'home'),
              bases:
                selected.play?.outcome === 'single'
                  ? [selected.batterId, null, null]
                  : [null, null, null],
            },
          },
        },
      }),
    );
    await replay.reload();
    await expectAlignedFlight(replay, 'catcher');

    selected = out;
    await replay.reload();
    await expectAlignedFlight(replay, 'first');
    await expect(replay.locator('.fielder-motion [data-position="SS"]')).toBeVisible();
    await expect(replay.locator('.fielding-credit')).toContainText('SS → 1B');

    selected = force;
    await replay.reload();
    await expectAlignedFlight(replay, 'second');
    await expect(replay.locator('.runner-motion [data-result="out"]')).toHaveCount(1);

    selected = returned;
    await replay.reload();
    await expectAlignedFlight(replay, { fielder: returned.play?.defense.at(-1)?.fielder ?? '' });
    await expect(replay.locator('.fielding-credit')).toContainText('Ball returned');
    const batterRunner = replay.locator(`.runner-motion [data-runner="${returned.batterId}"]`);
    const batter = [...final.away.lineup, ...final.home.lineup].find(
      ({ id }) => id === returned.batterId,
    );
    await expect(batterRunner.locator('title')).toHaveText(batter?.name ?? '');
    await expectSameCenter(
      batterRunner.locator('circle'),
      replay.locator('svg.diamond .base').nth(0),
    );
    await batterRunner.locator('circle').hover();
    await expect(batterRunner.locator('.runner-tooltip')).toBeVisible();

    const landing = { x: 0, y: 0.55 };
    const pickup = { x: 0, y: 0.58 };
    const runnerId = final.away.lineup[1].id;
    const contact = {
      ...landing,
      kind: 'flyBall' as const,
      launchAngle: 35,
      fielder: 'CF' as const,
      fielding: {
        fielder: 'CF' as const,
        reactionMs: 200,
        arrivalMs: 3100,
        ballArrivalMs: 2800,
        possessionMs: 3200,
      },
      motion: [
        { kind: 'flight' as const, from: baseCoordinates[4], to: landing, startMs: 0, endMs: 2800 },
        { kind: 'roll' as const, from: landing, to: pickup, startMs: 2800, endMs: 3200 },
        {
          kind: 'throw' as const,
          from: pickup,
          to: baseCoordinates[2],
          startMs: 3400,
          endMs: 3900,
        },
      ],
    };
    selected = {
      ...returned,
      type: 'pitch',
      pitch: returned.pitch!,
      batterId: returned.batterId!,
      contact,
      play: {
        ...returned.play!,
        contact,
        outcome: 'single',
        defense: [
          { fielder: 'CF', at: { kind: 'contact' } },
          { fielder: '2B', at: { kind: 'base', base: 2 }, retires: runnerId },
        ],
        runners: [{ playerId: runnerId, from: 1, to: 2, result: 'out' }],
        liveBallRulings: [{ kind: 'tag', atMs: 4050, playerId: runnerId, base: 2 }],
      },
    };
    await replay.reload();
    await expectAlignedFlight(replay, { fielder: '2B' });
    await expect(replay.locator('.ball-bounce')).toHaveCount(1);
    await expect(replay.locator(`.runner-motion [data-runner="${runnerId}"]`)).toHaveCount(1);

    selected = force;
    endHalf = true;
    await replay.reload();
    await expect(replay.locator('.runner-motion [data-result="out"]')).toHaveCount(1);
    await expect(replay.locator('.runner-motion [data-result="safe"], .runner-rest')).toHaveCount(
      0,
    );

    const stable = await context.newPage();
    let displayed = pitch;
    let lastBallInPlay: typeof out | null = null;
    let mockCursor = 1000;
    let mockBatting: BattingSide = 'away';
    let unavailable = false;
    await stable.route('**/api/exhibition**', (route) =>
      unavailable
        ? route.abort()
        : route.fulfill({
            json: {
              cursor: mockCursor,
              events: [],
              snapshot: {
                ...final,
                status: 'playing',
                lineScore: final.result,
                boxScore: final.result,
                latest: displayed,
                lastBallInPlay,
                recentPlays: displayed.play ? [displayed] : [],
                atBat: { batterId: displayed.batterId, pitches: [displayed.pitch] },
                position: {
                  ...final.position,
                  batting: mockBatting,
                  inning: 4,
                  count: { balls: 1, strikes: 2 },
                  outs: 2,
                  bases: lastBallInPlay
                    ? [null, final.away.lineup[0].id, null]
                    : [null, null, null],
                },
              },
            },
          }),
    );
    await stable.goto(`${fixtureUrl}/exhibition`);
    const bug = stable.getByRole('region', { name: 'Live score', exact: true });
    await expect(bug.getByLabel('Top of inning 4')).toBeVisible();
    await expect(bug.getByLabel('Count 1 ball, 2 strikes')).toBeVisible();
    await expect(bug.getByLabel('2 outs')).toBeVisible();
    await expect(bug.getByLabel('Bases empty')).toBeVisible();
    const bases = await bug.locator('.scorebug-base').evaluateAll((markers) =>
      markers.map((marker) => {
        const { x, y, width, height } = marker.getBoundingClientRect();
        return { centerX: x + width / 2, centerY: y + height / 2, left: x, right: x + width };
      }),
    );
    const [first, second, third] = bases;
    expect(first.centerY).toBeCloseTo(third.centerY);
    expect(second.centerX).toBeCloseTo((first.centerX + third.centerX) / 2);
    expect(second.centerY).toBeLessThan(first.centerY);
    expect(third.right).toBeLessThan(second.left);
    expect(second.right).toBeLessThan(first.left);
    const awayTab = stable.getByRole('tab', { name: 'Breakwater Gulls' });
    const homeTab = stable.getByRole('tab', { name: 'Ironwood Foxes' });
    await expect(awayTab).toHaveAttribute('aria-selected', 'true');
    await awayTab.press('ArrowRight');
    await expect(homeTab).toBeFocused();
    await expect(stable.getByRole('table', { name: 'Batting · IRN' })).toBeVisible();
    const original = await visualizationPositions(stable);
    displayed = out;
    lastBallInPlay = out;
    mockCursor++;
    await expect(bug.getByLabel('Runners on second')).toBeVisible();
    await expectSameCenter(
      stable.locator('svg.diamond .runner-rest circle'),
      stable.locator('svg.diamond .base').nth(1),
    );
    await expect(stable.locator('.play-outcome')).toHaveText('Groundout');
    await expect(homeTab).toHaveAttribute('aria-selected', 'true');
    await expect(
      stable.getByRole('region', { name: 'Recent plays' }).locator('.inning-tag'),
    ).toHaveText(`${out.batting === 'away' ? 'TOP' : 'BOT'} ${out.inning}`);
    const groundDefense = out.batting === 'away' ? final.home : final.away;
    const shortstop = groundDefense.lineup.find(({ position }) => position === 'SS')?.name;
    const firstBaseman = groundDefense.lineup.find(({ position }) => position === '1B')?.name;
    await expect(stable.getByRole('region', { name: 'Recent plays' })).toContainText(
      `Groundout to SS ${shortstop} → 1B ${firstBaseman}`,
    );
    expect(await visualizationPositions(stable)).toEqual(original);

    displayed = pitch;
    mockCursor++;
    await expect(stable.getByLabel('Latest pitch')).toContainText('Called strike');
    await expect(stable.locator('.play-outcome')).toHaveText('Groundout');
    expect(await visualizationPositions(stable)).toEqual(original);

    await stable.setViewportSize({ width: 390, height: 844 });
    const mobile = await visualizationPositions(stable);
    displayed = force;
    lastBallInPlay = force;
    mockCursor++;
    await expect(stable.locator('.play-outcome')).toHaveText('Force out at second');
    expect(await visualizationPositions(stable)).toEqual(mobile);

    await awayTab.click();
    await expect(awayTab).toHaveAttribute('aria-selected', 'true');
    mockBatting = 'home';
    mockCursor++;
    await expect(bug.getByLabel('Bottom of inning 4')).toBeVisible();
    await expect(homeTab).toHaveAttribute('aria-selected', 'true');
    const beforeDisconnect = await visualizationPositions(stable);
    unavailable = true;
    const overlay = stable.getByRole('status', { name: 'Connection lost' });
    await expect(overlay).toContainText('Reconnecting automatically');
    const viewport = await stable.evaluate(() => ({
      width: document.body.getBoundingClientRect().width,
      height: window.innerHeight,
    }));
    expect(await overlay.boundingBox()).toEqual({ x: 0, y: 0, ...viewport });
    const message = await overlay.locator('.connection-message').boundingBox();
    expect(message && message.x + message.width / 2).toBeCloseTo(viewport.width / 2, 0);
    expect(message && message.y + message.height / 2).toBeCloseTo(viewport.height / 2, 0);
    expect(await visualizationPositions(stable)).toEqual(beforeDisconnect);
    unavailable = false;
    await expect(overlay).toBeHidden();
    await expect(homeTab).toHaveAttribute('aria-selected', 'true');

    displayed = caught;
    mockCursor++;
    const flyDefense = caught.batting === 'away' ? final.home : final.away;
    const glove = flyDefense.lineup.find(({ position }) => position === caught.contact?.fielder);
    await expect(stable.getByRole('region', { name: 'Recent plays' })).toContainText(
      `Flyout to ${glove?.position} ${glove?.name}`,
    );

    const skipped = await context.newPage();
    const winningRuns = final.result.away.runs + 1;
    await skipped.route('**/api/exhibition', (route) =>
      route.fulfill({
        json: {
          ...game,
          events: [],
          snapshot: {
            ...final,
            result: {
              ...final.result,
              home: {
                ...final.result.home,
                runs: winningRuns,
                innings: [0, 0, 0, 0, 0, 0, 0, winningRuns, null],
              },
            },
          },
        },
      }),
    );
    await skipped.goto(`${fixtureUrl}/exhibition`);
    await expect(
      skipped.getByRole('table', { name: 'Line score' }).getByTitle('Half inning skipped'),
    ).toHaveText('X');
  },
);

test('the field clears stranded runners and follows the scorebug after reconnecting', async ({
  page,
  request,
}, testInfo) => {
  await trackRenderMetrics(page);
  const { snapshot: fixture } = (await (
    await request.get('/api/exhibition')
  ).json()) as ExhibitionUpdate;
  const [runner, teammate] = fixture.home.lineup;
  const batter = fixture.away.lineup[0];
  const emptyScore: TeamBoxScore = {
    innings: [],
    runs: 0,
    hits: 0,
    errors: 0,
    fairContacts: 0,
    groundBalls: 0,
    batting: [],
    pitching: { outs: 0, hits: 0, runs: 0, walks: 0, strikeouts: 0, pitches: 0 },
  };
  const score = { away: emptyScore, home: emptyScore };
  const pitch = (
    sequence: number,
    batting: BattingSide,
    inning: number,
    batterId: string,
  ): GamePitchEvent => ({
    sequence,
    batting,
    inning,
    batterId,
    pitch: {
      kind: 'fastball',
      velocity: 93,
      x: 0,
      y: 0,
      outcome: 'calledStrike',
      countBefore: { balls: 2, strikes: 1 },
    },
  });
  const advance = (sequence: number, to: 2 | 3): GamePitchEvent => {
    const event = pitch(sequence, 'away', 9, batter.id);
    return {
      ...event,
      runnerPlay: {
        inning: 9,
        batting: 'away',
        runnerId: batter.id,
        from: to === 2 ? 1 : 2,
        to,
        outcome: 'stolenBase',
        thrown: false,
        defense: [],
        afterPlateAppearances: 0,
      },
    };
  };
  const snapshot = (
    latest: GamePitchEvent,
    bases: GamePosition['bases'],
    batting = latest.batting,
    inning = latest.inning,
  ): Extract<ExhibitionSnapshot, { status: 'playing' }> => ({
    ...fixture,
    status: 'playing',
    latest,
    lastBallInPlay: null,
    recentPlays: [],
    position: {
      bases,
      batting,
      inning,
      batterId: latest.batterId,
      count: { balls: 2, strikes: 2 },
      outs: 0,
      runs: { away: 1, home: 2 },
    },
    lineScore: score,
    boxScore: score,
    atBat: { batterId: latest.batterId, pitches: [latest.pitch] },
  });

  let current = snapshot(pitch(230, 'home', 8, runner.id), [runner.id, teammate.id, null]);
  let events: GamePitchEvent[] = [];
  let disconnected = false;
  await page.route('**/api/league/games/base-sync**', (route) => {
    if (disconnected) return route.abort();
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    return route.fulfill({
      json: {
        snapshot: current,
        cursor: current.latest?.sequence,
        events: events.filter(({ sequence }) => sequence > after),
      },
    });
  });

  await page.goto('/league/games/base-sync');
  const field = page.getByRole('img', { name: 'Baseball diamond with fielders and bases' });
  const bug = page.getByRole('region', { name: 'Live score', exact: true });
  await expect(bug.getByLabel('Runners on first, second')).toBeVisible();
  await expect(field).toHaveCSS('filter', 'none');
  await expect(field.locator('.runner:visible')).toHaveCount(2);
  const initial = await readRenderMetrics(page);

  const halfEnd = pitch(231, 'home', 8, runner.id);
  current = snapshot(halfEnd, [null, null, null], 'away', 9);
  events = [halfEnd];
  await expect(bug.getByLabel('Top of inning 9')).toBeVisible();
  await expect(bug.getByLabel('Bases empty')).toBeVisible();
  await expect(field).toHaveCSS('filter', 'grayscale(1)');
  await expect(field.locator('.runner')).toHaveCount(0);

  const wrongDestination = advance(232, 2);
  current = snapshot(wrongDestination, [null, null, batter.id]);
  events = [wrongDestination];
  await expect(bug.getByLabel('Runners on third')).toBeVisible();
  await expect(field).toHaveCSS('filter', 'none');
  await expectSameCenter(field.locator('.runner-rest circle'), field.locator('.base').nth(2));
  await expect(field.locator('.runner-motion')).toHaveCount(0);
  const active = await readRenderMetrics(page);

  disconnected = true;
  await expect(page.getByRole('status', { name: 'Connection lost' })).toBeVisible();
  const skipped = pitch(233, 'away', 9, batter.id);
  const caughtUp = advance(234, 2);
  current = snapshot(caughtUp, [null, batter.id, null]);
  events = [skipped, caughtUp];
  disconnected = false;
  await expect(page.getByRole('status', { name: 'Connection lost' })).toBeHidden();
  await expect(bug.getByLabel('Runners on second')).toBeVisible();
  await expectSameCenter(field.locator('.runner-rest circle'), field.locator('.base').nth(1));
  await expect(field.locator('.runner-motion')).toHaveCount(0);
  const recovered = await readRenderMetrics(page);
  expect(initial.commits).toBeGreaterThan(0);
  expect(active.commits).toBeGreaterThan(initial.commits);
  expect(recovered.commits).toBeGreaterThan(active.commits);
  const delta = (before: typeof initial, after: typeof initial) => ({
    commits: after.commits - before.commits,
    longTasks: after.longTasks.slice(before.longTasks.length),
  });
  process.stdout.write(
    `Game render measurements: ${JSON.stringify({ active: delta(initial, active), recovered: delta(active, recovered) })}\n`,
  );
  await testInfo.attach('game-render-measurements', {
    body: JSON.stringify({ initial, active, recovered }),
    contentType: 'application/json',
  });
});

async function visualizationPositions(page: Page) {
  return Promise.all([
    page.locator('svg.diamond').boundingBox(),
    page.locator('svg.zone-chart').boundingBox(),
    page.getByRole('region', { name: 'Ball in play' }).boundingBox(),
  ]);
}

async function expectSameCenter(first: Locator, second: Locator) {
  await expect(first).toBeVisible();
  const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
  if (!a || !b) throw new Error('Expected both field markers to be visible.');
  const offset = Math.hypot(
    a.x + a.width / 2 - b.x - b.width / 2,
    a.y + a.height / 2 - b.y - b.height / 2,
  );
  expect(offset).toBeLessThan(1);
}

async function expectAlignedFlight(
  page: Page,
  destination: 'catcher' | 'first' | 'second' | { fielder: string },
) {
  await expect(page.locator('.ball-motion circle')).toBeVisible();
  const distances = await page.locator('svg.diamond').evaluate((element, target) => {
    const svg = element as unknown as SVGSVGElement;
    const ball = svg.querySelector('.ball-motion circle');
    const motion = svg.querySelector<SVGAnimationElement>('.ball-motion animateMotion');
    const mound = svg.querySelector('ellipse.field-dirt');
    const plate = svg.querySelector('.home-plate');
    const expected =
      typeof target === 'object'
        ? svg.querySelector(`.fielder-motion [data-position="${target.fielder}"] circle`)
        : target === 'catcher'
          ? svg.querySelector('[data-position="C"] circle')
          : svg.querySelectorAll('.base')[target === 'first' ? 0 : 1];
    if (!ball || !motion || !mound || !plate || !expected)
      throw new Error('Missing SVG flight geometry.');

    const center = (target: Element) => {
      const bounds = target.getBoundingClientRect();
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    };
    const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.hypot(a.x - b.x, a.y - b.y);
    svg.pauseAnimations();
    const start = motion.getStartTime();
    const duration = motion.getSimpleDuration();
    svg.setCurrentTime(start + 0.001);
    const release = distance(center(ball), center(mound));
    const plateTime = Number(motion.getAttribute('keyTimes')?.split(';')[1]);
    svg.setCurrentTime(start + duration * plateTime);
    const crossing = distance(center(ball), center(plate));
    svg.setCurrentTime(start + duration);
    const arrival = distance(center(ball), center(expected));
    return { release, crossing, arrival };
  }, destination);

  expect(distances.release).toBeLessThan(2);
  expect(distances.crossing).toBeLessThan(7);
  expect(distances.arrival).toBeLessThan(2);
}
