import { expect, test } from '@playwright/test';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { createPlayback } from '#server/games/playback';

test('warmup has no actors, restores color one second early, and announces the incoming batter', async ({
  page,
}) => {
  const start = new Date('2026-12-07T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start);
  const initial = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  }).snapshot();
  let warming = true;
  let resumeAt = start.getTime() + 10000;
  await page.route('**/api/exhibition?*', update);
  await page.route('**/api/exhibition', update);
  async function update(route: import('@playwright/test').Route) {
    const now = await page.evaluate(() => Date.now());
    await route.fulfill({
      json: {
        snapshot: { ...initial, lifecycle: warming ? 'warming' : undefined },
        cursor: 0,
        events: [],
        fieldInactiveDelayMs: 0,
        fieldResumeInMs: Math.max(0, resumeAt - now),
      },
    });
  }
  await page.goto('/exhibition');
  const field = page.locator('.diamond');
  await expect(field).toBeVisible();
  await expect(field.locator('.field-actor, .ball, .ball-trail')).toHaveCount(0);
  await expect(field).toHaveAttribute('data-inactive', 'true');
  await page.clock.runFor(8500);
  await expect(field).toHaveAttribute('data-inactive', 'true');
  await page.clock.runFor(500);
  await expect(field).toHaveAttribute('data-inactive', 'false');
  await expect(field.locator('.field-actor')).toHaveCount(0);
  warming = false;
  resumeAt = start.getTime() + 12000;
  await page.clock.runFor(2000);
  await expect(field.locator('.fielder')).toHaveCount(9);
  await page.clock.runFor(1000);
  await expect(page.getByRole('status', { name: 'Play result on the field' })).toContainText(
    `Now batting: ${exhibitionFixture.away.lineup[0].name}`,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('a half break prepares the new defense one second before its first pitch', async ({
  page,
}) => {
  const start = new Date('2026-12-07T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start);
  const playback = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  });
  while (playback.snapshot().position.batting === 'away') playback.advance();
  const snapshot = playback.snapshot();
  await page.route('**/api/exhibition*', async (route) => {
    const now = await page.evaluate(() => Date.now());
    await route.fulfill({
      json: {
        snapshot,
        cursor: snapshot.latest?.sequence ?? 0,
        events: [],
        fieldInactiveDelayMs: 0,
        fieldResumeInMs: Math.max(0, start.getTime() + 5000 - now),
      },
    });
  });
  await page.goto('/exhibition');
  await expect(page.locator('.diamond')).toHaveAttribute('data-inactive', 'true');
  await page.clock.runFor(3500);
  await expect(page.locator('.diamond')).toHaveAttribute('data-inactive', 'true');
  await page.clock.runFor(500);
  await expect(page.locator('.diamond')).toHaveAttribute('data-inactive', 'false');
  await expect(page.getByRole('status', { name: 'Play result on the field' })).toContainText(
    `Now batting: ${exhibitionFixture.home.lineup[0].name}`,
  );
});
