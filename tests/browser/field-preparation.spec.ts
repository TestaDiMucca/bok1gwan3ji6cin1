import { expect, test } from '@playwright/test';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { plateAppearanceLabel } from '#copy/en/baseball/baseball';
import { gamePlayers } from '#helpers/game-players';

test('field notices stay for five seconds and fade out', async ({ page }) => {
  const start = new Date('2026-12-07T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start);
  const snapshot = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  }).snapshot();
  await page.route('**/api/exhibition*', (route) =>
    route.fulfill({
      json: { snapshot, cursor: 0, events: [], fieldInactiveDelayMs: 0, fieldResumeInMs: 0 },
    }),
  );
  await page.goto('/exhibition');
  await expect(page.locator('.diamond')).toBeVisible();
  await page.clock.runFor(1);
  const notice = page
    .getByRole('status', { name: 'Play result on the field' })
    .locator('.ui-toast-content');
  await expect(notice).toContainText(`Now batting: ${exhibitionFixture.away.lineup[0].name}`);
  await expect(notice).toHaveCSS('animation-name', 'field-toast-in, field-toast-fade');
  await expect(notice).toHaveCSS('animation-delay', '0s, 4.5s');
  await expect(notice).toHaveCSS('animation-duration', '0.25s, 0.5s');
  await page.clock.runFor(4999);
  await expect(notice).toHaveCount(1);
  await page.clock.runFor(1);
  await expect(notice).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(page.locator('.diamond')).toBeVisible();
  await page.clock.runFor(1);
  await expect(notice).toHaveCSS('animation-name', 'none');
});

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
  await expect(field.locator('.fielder:not(.field-batter)')).toHaveCount(9);
  await expect(field.locator('.field-batter')).toHaveCount(1);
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

test('resets the field and clears the last result one second before the next pitch', async ({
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
  let snapshot = playback.snapshot();
  let event: Exclude<typeof snapshot.latest, null> | undefined;
  for (let pitch = 0; pitch < 300 && snapshot.status === 'playing'; pitch++) {
    const latest = snapshot.latest;
    if (latest?.play && latest.contact && latest.play.defense.length) {
      event = latest;
      break;
    }
    playback.advance();
    snapshot = playback.snapshot();
  }
  if (!event || !event.play || !event.contact || snapshot.status !== 'playing')
    throw new Error('Expected a live fielded plate appearance');
  const result = plateAppearanceLabel(event.play);
  const sequence = event.sequence;
  const batter = gamePlayers(snapshot[snapshot.position.batting]).find(
    ({ id }) => id === snapshot.position.batterId,
  );
  if (!batter) throw new Error('Expected a batter for the next pitch');
  const resumeAt = start.getTime() + 2500;
  let polls = 0;
  await page.route('**/api/exhibition?*', update);
  await page.route('**/api/exhibition', update);
  async function update(route: import('@playwright/test').Route) {
    const firstPoll = polls++ === 0;
    const now = await page.evaluate(() => Date.now());
    await route.fulfill({
      json: {
        snapshot,
        cursor: firstPoll ? sequence - 1 : sequence,
        events: firstPoll || polls > 2 ? [] : [event],
        fieldInactiveDelayMs: 0,
        fieldResumeInMs: Math.max(0, resumeAt - now),
      },
    });
  }

  await page.goto('/exhibition');
  const field = page.locator('.diamond');
  await expect(field.locator('.ball')).toHaveCount(1);
  const resultToast = page.getByRole('status', { name: 'Play result on the field' });
  await page.clock.runFor(500);
  await expect(resultToast).toContainText(result);
  const before = await field
    .locator('.fielder')
    .evaluateAll((fielders) =>
      fielders.map((fielder) =>
        fielder.closest('.field-actor')?.querySelector('.actor-rest')?.getAttribute('transform'),
      ),
    );
  await page.clock.runFor(999);
  await expect(field.locator('.ball-motion .ball')).toBeVisible();
  await page.clock.runFor(1);
  await expect(field.locator('.ball')).toHaveCount(0);
  await expect(field.locator('.fielder-covering')).toHaveCount(0);
  await expect(resultToast).toContainText(`Now batting: ${batter.name}`);
  await expect(resultToast.locator('.ui-toast-content')).toHaveCount(2);
  await expect(resultToast).toContainText(result);
  const after = await field
    .locator('.fielder')
    .evaluateAll((fielders) =>
      fielders.map((fielder) =>
        fielder.closest('.field-actor')?.querySelector('.actor-rest')?.getAttribute('transform'),
      ),
    );
  expect(after).not.toEqual(before);
});
