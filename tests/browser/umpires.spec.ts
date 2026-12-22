import { expect, test } from '@playwright/test';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { neutralPortrait } from '#data/portraits/catalog';

const card = {
  pitches: 100,
  correct: 96,
  edgePitches: 20,
  edgeCorrect: 16,
  consistent: 70,
  comparable: 80,
  baserunnerCalls: 2,
  baserunnerCorrect: 1,
};

test('opens umpire ratings from the league Other tab', async ({ page, request }) => {
  const id = 'continental/umpire/0';
  await page.route('**/api/leagues/continental/umpires?*', (route) =>
    route.fulfill({ json: { crews: [{ id, chief: 'Chief Rivera', games: 2, card }] } }),
  );
  await page.route('**/api/umpires/**', (route) =>
    route.fulfill({
      json: {
        id,
        chief: 'Chief Rivera',
        portrait: neutralPortrait,
        league: { id: 'continental', name: 'Continental' },
        career: { games: 2, card },
        seasons: [{ number: 1, name: 'First season', phase: 'regular', games: 2, card }],
      },
    }),
  );
  await page.goto('/league/other');
  const season = page.getByRole('region', { name: 'Umpire scorecards' });
  await expect(season).toContainText('Chief Rivera');
  await expect(season).toContainText('96.0% (100)');
  await season.getByRole('link', { name: 'Chief Rivera' }).click();
  await expect(page.getByRole('heading', { name: 'Chief Rivera' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Career ratings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Season ratings' })).toBeVisible();
  await expect(
    page.getByRole('columnheader', { name: 'Baserunner accuracy' }).first(),
  ).toBeVisible();
  expect((await request.get('/api/manage/umpires')).status()).toBe(401);
});

test('shows the crew chief beneath the manager when a game finishes', async ({ page }) => {
  const playback = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  });
  const live = playback.snapshot();
  while (playback.snapshot().status === 'playing') playback.advance();
  const final = playback.snapshot();
  let finished = false;
  let requests = 0;
  await page.route('**/api/league/games/umpire-live*', (route) => {
    requests++;
    return route.fulfill({
      json: {
        snapshot: finished ? { ...final, umpireChief: 'Chief Rivera' } : live,
        cursor: 0,
        events: [],
      },
    });
  });
  await page.goto('/league/games/umpire-live');
  await expect.poll(() => requests).toBeGreaterThan(0);
  finished = true;
  await expect(page.getByRole('table', { name: 'Umpire crew chief' })).toContainText(
    'Chief Rivera',
  );
  await expect(page.getByRole('region', { name: 'Umpire scorecard' })).toHaveCount(0);
});
