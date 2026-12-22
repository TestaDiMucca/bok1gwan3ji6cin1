import { expect, test } from '@playwright/test';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import type { FrozenParkContext, ParkWallDistances } from '#models/park';
import type { GamePitchEvent } from '#models/game-result';
import { mkdir } from 'node:fs/promises';

const examples: { name: string; walls?: ParkWallDistances }[] = [
  { name: 'baseline' },
  { name: 'minimum', walls: { leftField: 250, centerField: 250, rightField: 250 } },
  { name: 'maximum', walls: { leftField: 500, centerField: 500, rightField: 500 } },
  { name: 'neutral', walls: { leftField: 330, centerField: 400, rightField: 330 } },
  { name: 'compact', walls: { leftField: 300, centerField: 375, rightField: 300 } },
  { name: 'spacious', walls: { leftField: 350, centerField: 420, rightField: 350 } },
  { name: 'short-left', walls: { leftField: 280, centerField: 400, rightField: 370 } },
  { name: 'short-right', walls: { leftField: 370, centerField: 400, rightField: 280 } },
];

function park(wallDistances: ParkWallDistances): FrozenParkContext {
  return {
    id: 'shared-park',
    revision: 1,
    cityId: 'city',
    city: 'City',
    name: 'Review Field',
    capacity: 30000,
    tier: 'earth',
    quirks: [],
    wallDistances,
    policy: parkEffectPolicy,
  };
}

const contact: GamePitchEvent = {
  sequence: 1,
  inning: 1,
  batting: 'away',
  batterId: exhibitionFixture.away.lineup[0].id,
  pitch: {
    kind: 'fastball',
    velocity: 90,
    x: 0,
    y: 0,
    countBefore: { balls: 0, strikes: 0 },
    outcome: 'inPlay',
  },
  contact: { x: 0, y: 0.96, launchAngle: 30, kind: 'flyBall' },
};

const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="#d33" d="M50 2 98 50 50 98 2 50Z"/><path fill="#235" d="M32 25H48V43H62V25H78V75H62V57H48V75H32Z"/></svg>`;

test('home park field examples retain home branding and expose comparable fly-ball distances', async ({
  page,
}) => {
  let context: FrozenParkContext | undefined;
  let batting: 'home' | 'away' = 'away';
  let homeId = 'first-home';
  const initial = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  }).snapshot();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/artwork/field-review-logo*', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: logo,
    }),
  );
  await page.route('**/api/exhibition*', (route) =>
    route.fulfill({
      json: {
        snapshot: {
          ...initial,
          parkContext: context,
          home: { ...initial.home, id: homeId, logoId: 'field-review-logo' },
          position: { ...initial.position, batting },
          latest: contact,
          lastBallInPlay: contact,
        },
        cursor: 1,
        events: [],
      },
    }),
  );
  const directory = '/private/tmp/baseball-park-review-final';
  await mkdir(directory, { recursive: true });
  const comparisons: string[] = [];
  for (const example of examples) {
    context = example.walls ? park(example.walls) : undefined;
    await page.goto('/exhibition');
    const field = page.locator('.diamond');
    await expect(field).toBeVisible();
    await expect(page.locator('.play-result')).toContainText('Projected distance384 ft');
    await expect(page.locator('.field-distance')).toHaveCount(0);
    await expect(field.locator('.field-home-logo')).toHaveAttribute('data-home-team', homeId);
    if (!context)
      await expect(field.locator('.field-wall')).toHaveAttribute(
        'd',
        'M96 245Q343 64 592 245V229Q343 48 96 229Z',
      );
    const screenshot = await page
      .locator('.ballpark')
      .screenshot({ path: `${directory}/${example.name}.png` });
    comparisons.push(
      `<figure><figcaption>${example.name}${example.walls ? ` · ${example.walls.leftField} / ${example.walls.centerField} / ${example.walls.rightField} ft` : ' · default field'}</figcaption><img src="data:image/png;base64,${screenshot.toString('base64')}"></figure>`,
    );
  }
  context = {
    ...park({ leftField: 330, centerField: 400, rightField: 330 }),
    groundRules: [{ name: 'Center fence', from: -10, to: 10, award: 2 }],
  };
  await page.reload();
  await expect(page.locator('.exhibition-views > :first-child')).toHaveClass(/ballpark/);
  await expect(page.getByRole('link', { name: 'Review Field' })).toHaveCount(0);
  const fieldPanel = await page.locator('.ballpark').boundingBox();
  const strikePanel = await page.locator('.strike-zone').boundingBox();
  expect(fieldPanel!.width).toBeGreaterThan(strikePanel!.width);
  await expect(page.locator('.field-ground-rules title').first()).toHaveText('Center fence');
  const before = await page.locator('.field-wall').getAttribute('d');
  batting = 'home';
  await page.reload();
  await expect(page.locator('.field-home-logo')).toHaveAttribute('data-home-team', homeId);
  await expect(page.locator('.field-wall')).toHaveAttribute('d', before!);
  homeId = 'second-home';
  await page.reload();
  await expect(page.locator('.field-home-logo')).toHaveAttribute('data-home-team', homeId);
  await expect(page.locator('.field-wall')).toHaveAttribute('d', before!);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.ballpark').screenshot({ path: `${directory}/narrow.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.setContent(
    `<style>body{margin:16px;background:#f4f1e7;font:16px system-ui}main{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0}figcaption{font-weight:600;margin-bottom:8px}img{width:100%;display:block}</style><main>${comparisons.join('')}</main>`,
  );
  await page.screenshot({ path: `${directory}/comparison.png`, fullPage: true });
});
