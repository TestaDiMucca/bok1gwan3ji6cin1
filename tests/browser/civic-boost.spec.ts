import { expect, test } from '@playwright/test';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { createPlayback } from '#server/baseball/simulation/games/playback';

test('shows civic support beside a player until the boost expires', async ({ page }) => {
  const [batter, ...lineup] = exhibitionFixture.away.lineup;
  const snapshot = createPlayback({
    fixture: {
      ...exhibitionFixture,
      differentiation: { modifiers: true, quirks: false },
      away: {
        ...exhibitionFixture.away,
        lineup: [
          {
            ...batter,
            modifiers: [
              {
                source: 'civic',
                civicSupporter: 'Ada Rivera',
                kind: 'hot',
                magnitude: 0.08,
                remainingInnings: 3,
              },
            ],
          },
          ...lineup,
        ],
      },
    },
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  }).snapshot();
  if (snapshot.status !== 'playing') throw new Error('Expected an active game.');
  let inning = 2;
  await page.route('**/api/exhibition*', (route) =>
    route.fulfill({
      json: {
        snapshot: { ...snapshot, position: { ...snapshot.position, inning, batterId: batter.id } },
        cursor: inning,
        events: [],
      },
    }),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/exhibition');
  const matchup = page.locator('.live-matchup');
  const icon = matchup.getByLabel('Civic boost', { exact: true });
  await expect(icon).toBeVisible();
  await expect(
    page.locator('.game-box-tables').getByLabel('Civic boost', { exact: true }),
  ).toBeVisible();
  await icon.scrollIntoViewIfNeeded();
  await icon.evaluate((element) => element.focus({ preventScroll: true }));
  await expect(page.getByRole('tooltip')).toHaveText(
    'Supported by Ada Rivera. 2 innings remaining.',
  );

  inning = 3;
  await expect(page.getByRole('img', { name: 'Top of inning 3' })).toBeVisible();
  await icon.blur();
  await icon.hover();
  await expect(page.getByRole('tooltip')).toHaveText(
    'Supported by Ada Rivera. 1 inning remaining.',
  );

  inning = 4;
  await expect(page.getByLabel('Civic boost', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
});
