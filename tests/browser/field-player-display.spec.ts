import { expect, test } from '@playwright/test';
import { neutralPortrait } from '#data/portraits/catalog';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { gamePlayers } from '#helpers/game-players';

test('field portraits persist and keep occupied bases visible with reduced motion', async ({
  page,
}) => {
  const playback = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  });
  const initial = playback.snapshot();
  if (initial.status !== 'playing') throw new Error('Expected a playing exhibition.');
  const runner = initial.away.lineup[1];
  const pinch = {
    ...initial.away.lineup[0],
    id: 'pinch',
    name: 'Pinch Hitter',
    bats: 'switch' as const,
  };
  const shortstop = {
    ...initial.home.lineup[0],
    id: 'reserve-ss',
    name: 'Reserve Shortstop',
    position: 'SS' as const,
  };
  const relief = {
    ...initial.home.startingPitcher,
    id: 'relief-left',
    throws: 'left' as const,
    repertoire: [{ kind: 'fastball' as const, velocity: 90 }],
    workloadRole: 'short' as const,
  };
  let substituted = false;
  const playerAppearance = Object.fromEntries(
    [...gamePlayers(initial.away), initial.home.startingPitcher, pinch, shortstop, relief].map(
      ({ id }) => [id, { artwork: { recipe: neutralPortrait } }],
    ),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/exhibition*', (route) =>
    route.fulfill({
      json: {
        cursor: 1,
        events: [],
        snapshot: {
          ...initial,
          playerAppearance,
          away: substituted
            ? { ...initial.away, available: { bench: [pinch], relief: [] } }
            : initial.away,
          home: substituted
            ? { ...initial.home, available: { bench: [shortstop], relief: [relief] } }
            : initial.home,
          position: {
            ...initial.position,
            bases: [runner.id, null, null],
            ...(substituted && {
              batterId: pinch.id,
              fielders: { SS: shortstop.id, P: relief.id },
            }),
          },
        },
      },
    }),
  );
  await page.goto('/settings');
  const setting = page.getByLabel('Field player display');
  await expect(setting).toHaveValue('markers');
  await setting.focus();
  await expect(setting).toBeFocused();
  await setting.selectOption('portraits');
  await expect(setting).toHaveValue('portraits');
  await page.goto('/exhibition');
  const field = page.getByRole('img', { name: 'Baseball diamond with fielders and bases' });
  const portrait = field.locator('.runner-rest .field-mini-portrait');
  await expect(portrait).toBeVisible();
  const runnerActor = field.locator('.runner-rest .runner');
  await expect(runnerActor.locator('.portrait-position')).toHaveText('SS');
  await portrait.hover();
  await expect(runnerActor.locator('.runner-tooltip')).toBeVisible();
  await expect(runnerActor.locator('.runner-tooltip')).toHaveText(runner.name);
  await expect(portrait).toHaveCSS('user-select', 'none');
  const batter = field.locator('.field-batter');
  await expect(batter.locator('.portrait-position')).toHaveText(initial.away.lineup[0].position);
  await batter.locator('.field-mini-portrait').hover();
  await expect(batter.locator('.fielder-tooltip')).toBeVisible();
  await expect(batter.locator('.fielder-tooltip')).toHaveText(initial.away.lineup[0].name);
  const [art, base] = await Promise.all([
    portrait.boundingBox(),
    field.locator('.base').first().boundingBox(),
  ]);
  expect(art).not.toBeNull();
  expect(base).not.toBeNull();
  expect(art!.y + art!.height).toBeLessThan(base!.y + base!.height / 2);
  await expect(field.locator('.fielder-rest .field-mini-portrait').first()).toBeVisible();
  await expect(field.locator('.fielder-rest .field-mini-portrait')).toHaveCount(9);
  await page.reload();
  await expect(portrait).toBeVisible();
  substituted = true;
  await page.reload();
  await expect(field.locator('.fielder-rest [data-position="SS"] title')).toHaveText(
    'SS · Reserve Shortstop',
  );
  await expect(field.locator('.fielder-rest .field-mini-portrait')).toHaveCount(9);
  await expect(field.locator('.field-batter title')).toHaveText('Pinch Hitter');
  await expect(field.locator('.field-batter')).toHaveAttribute('transform', 'translate(298 426)');
  await page.goto('/settings');
  await expect(setting).toHaveValue('portraits');
  await setting.selectOption('markers');
  await page.goto('/exhibition');
  await expect(field.locator('.field-mini-portrait')).toHaveCount(0);
});
