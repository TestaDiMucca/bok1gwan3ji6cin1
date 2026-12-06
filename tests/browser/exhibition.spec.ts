import { expect, test, type Locator, type Page } from '@playwright/test';
import type { ExhibitionUpdate } from '#models/exhibition';
import type { BattingSide } from '#models/game-result';

test('the exhibition keeps playing when viewers leave and shares the final box score', async ({ page, context, request }) => {
  await page.goto('/exhibition');
  await expect(page).toHaveTitle('The Baseball · Exhibition');
  await expect(page.getByRole('heading', { name: 'Breakwater Gulls' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ironwood Foxes' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Breakwater Gulls batting order' }).getByRole('listitem')).toHaveCount(9);

  const spectator = await context.newPage();
  await spectator.goto('/exhibition');
  await expect(spectator.getByRole('button', { name: 'Start exhibition' })).toBeEnabled();

  await page.getByRole('button', { name: 'Start exhibition' }).click();
  await expect(page.getByRole('status')).toHaveText('Live');
  await expect(page.getByRole('region', { name: 'Live score', exact: true })).toBeVisible();
  await expect(spectator.getByRole('status')).toHaveText('Live');
  await expect(page.getByLabel('Latest pitch')).toContainText('mph');
  await expect(page.getByRole('heading', { name: 'Strike zone' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Pitches this at-bat' })).toContainText('mph');
  await expect(page.getByRole('img', { name: 'Baseball diamond with fielders and bases' })).toBeVisible();
  await expect(page.locator('.ball-motion circle')).toBeVisible();
  await expect(page.locator('.ball-motion animateMotion')).toHaveCount(1);

  const { cursor } = await (await request.get('/api/exhibition')).json();
  await page.close();
  await spectator.close();
  await expect.poll(async () => (await (await request.get('/api/exhibition')).json()).cursor).toBeGreaterThan(cursor);

  const returning = await context.newPage();
  await returning.setViewportSize({ width: 390, height: 844 });
  await returning.emulateMedia({ reducedMotion: 'reduce' });
  await returning.goto('/exhibition');
  await expect(returning.getByLabel('Latest pitch')).toContainText('mph');
  const field = returning.getByRole('img', { name: 'Baseball diamond with fielders and bases' });
  const fieldBounds = await field.boundingBox();
  expect(fieldBounds?.width).toBeLessThan(390);
  await expect(returning.locator('.ball-motion')).toBeHidden();
  await expect(returning.locator('.ball-rest')).toBeVisible();
  await expect(returning.getByRole('status')).toHaveText('Final', { timeout: 20_000 });
  await expect(field.locator('.runner:visible, .base-occupied')).toHaveCount(0);
  const score = returning.getByRole('table', { name: 'Line score' });
  await expect(score.getByRole('row')).toHaveCount(3);
  await expect(score.getByRole('columnheader', { name: 'R', exact: true })).toBeVisible();
  await expect(score.getByRole('columnheader', { name: 'H', exact: true })).toBeVisible();
  await expect(score.getByRole('columnheader', { name: 'E', exact: true })).toBeVisible();
  await expect(returning.getByText('GB%', { exact: true })).toHaveCount(2);
  await expect(score.getByRole('row', { name: /Breakwater Gulls/ }).locator('.total-start')).toHaveText('3');
  await expect(score.getByRole('row', { name: /Ironwood Foxes/ }).locator('.total-start')).toHaveText('1');
  await expect(score.locator('tbody .total:last-child')).toHaveText(['0', '0']);
  const scoreText = await score.innerText();
  await expect(returning.getByRole('table', { name: 'Ironwood Foxes pitching' })).toBeVisible();
  await expect(returning.getByRole('heading', { name: 'Play log' })).toBeVisible();
  await expect(returning.getByRole('region', { name: 'Play log' }).getByRole('img', { name: 'Bottom of inning 9' }).first()).toHaveText('BOT 9');
  await returning.locator('.play-log > details[open] .play-list summary').first().click();
  await expect(returning.locator('.pitch-list:visible').first()).toContainText('mph');

  const replay = await context.newPage();
  await replay.goto('/exhibition');
  await expect(replay.getByRole('status')).toHaveText('Final');
  await expect(replay.getByRole('table', { name: 'Line score' })).toHaveText(scoreText, { useInnerText: true });
  await expect(replay.getByRole('button', { name: 'Start exhibition' })).toHaveCount(0);

  const game = await (await request.get('/api/exhibition?after=0')).json() as ExhibitionUpdate;
  const out = game.events.find((event) => event.contact?.fielder === 'SS' && event.play?.outcome === 'groundout');
  const caught = game.events.find((event) => event.batting === 'away' && event.play?.outcome === 'flyout' && event.play.defense[0]?.retires);
  const force = game.events.find((event) => event.play?.outcome === 'fieldersChoice');
  const returned = game.events.find((event) => event.play?.outcome === 'single' && event.play.defense.length > 1);
  const pitch = game.events.find((event) => event.pitch.outcome === 'calledStrike');
  if (!out || !caught || !force || !returned || !pitch || game.snapshot.status !== 'final') throw new Error('Expected a completed exhibition with defensive plays.');
  let selected = pitch;
  let endHalf = false;
  const final = game.snapshot;
  // Replay recorded actions at known SVG times instead of sampling automatic polling.
  await replay.route('**/api/exhibition', (route) => route.fulfill({ json: {
    ...game,
    events: [selected],
    snapshot: {
      ...final, latest: selected, atBat: { batterId: selected.batterId, pitches: selected.play?.pitches ?? [selected.pitch] },
      position: {
        ...final.position, outs: 0,
        batting: endHalf ? (selected.batting === 'away' ? 'home' : 'away') : selected.batting,
        inning: selected.inning + Number(endHalf && selected.batting === 'home'),
        bases: selected.play?.outcome === 'single' ? [selected.batterId, null, null] : [null, null, null],
      },
    },
  } }));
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
  await expectAlignedFlight(replay, 'second');
  await expect(replay.locator('.fielding-credit')).toContainText('Ball returned');
  const batterRunner = replay.locator(`.runner-motion [data-runner="${returned.batterId}"]`);
  const batter = [...final.away.lineup, ...final.home.lineup].find(({ id }) => id === returned.batterId);
  await expect(batterRunner.locator('title')).toHaveText(batter?.name ?? '');
  await expectSameCenter(batterRunner.locator('circle'), replay.locator('svg.diamond .base').nth(0));
  await batterRunner.locator('circle').hover();
  await expect(batterRunner.locator('.runner-tooltip')).toBeVisible();

  selected = force;
  endHalf = true;
  await replay.reload();
  await expect(replay.locator('.runner-motion [data-result="out"]')).toHaveCount(1);
  await expect(replay.locator('.runner-motion [data-result="safe"], .runner-rest, .base-occupied')).toHaveCount(0);

  const stable = await context.newPage();
  let displayed = pitch;
  let lastBallInPlay: typeof out | null = null;
  let mockCursor = 1000;
  let mockBatting: BattingSide = 'away';
  let unavailable = false;
  await stable.route('**/api/exhibition**', (route) => unavailable ? route.abort() : route.fulfill({ json: {
    cursor: mockCursor, events: [], snapshot: {
      ...final, status: 'playing', lineScore: final.result, boxScore: final.result, latest: displayed,
      lastBallInPlay, recentPlays: displayed.play ? [displayed] : [],
      atBat: { batterId: displayed.batterId, pitches: [displayed.pitch] },
      position: {
        ...final.position, batting: mockBatting, inning: 4, count: { balls: 1, strikes: 2 }, outs: 2,
        bases: lastBallInPlay ? [null, final.away.lineup[0].id, null] : [null, null, null],
      },
    },
  } }));
  await stable.goto('/exhibition');
  const bug = stable.getByRole('region', { name: 'Live score', exact: true });
  await expect(bug.getByLabel('Top of inning 4')).toBeVisible();
  await expect(bug.getByLabel('Count 1 ball, 2 strikes')).toBeVisible();
  await expect(bug.getByLabel('2 outs')).toBeVisible();
  await expect(bug.getByLabel('Bases empty')).toBeVisible();
  const bases = await bug.locator('.scorebug-base').evaluateAll((markers) => markers.map((marker) => {
    const { x, y, width, height } = marker.getBoundingClientRect();
    return { centerX: x + width / 2, centerY: y + height / 2, left: x, right: x + width };
  }));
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
  await expect(stable.getByRole('table', { name: 'Ironwood Foxes batting' })).toBeVisible();
  const original = await visualizationPositions(stable);
  displayed = out;
  lastBallInPlay = out;
  mockCursor++;
  await expect(bug.getByLabel('Runners on second')).toBeVisible();
  await expectSameCenter(stable.locator('svg.diamond .runner-rest circle'), stable.locator('svg.diamond .base').nth(1));
  await expect(stable.locator('.play-outcome')).toHaveText('Groundout');
  await expect(homeTab).toHaveAttribute('aria-selected', 'true');
  await expect(stable.getByRole('region', { name: 'Recent plays' }).locator('.inning-tag'))
    .toHaveText(`${out.batting === 'away' ? 'TOP' : 'BOT'} ${out.inning}`);
  const groundDefense = out.batting === 'away' ? final.home : final.away;
  const shortstop = groundDefense.lineup.find(({ position }) => position === 'SS')?.name;
  const firstBaseman = groundDefense.lineup.find(({ position }) => position === '1B')?.name;
  await expect(stable.getByRole('region', { name: 'Recent plays' })).toContainText(`Groundout to SS ${shortstop} → 1B ${firstBaseman}`);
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
  const viewport = await stable.evaluate(() => ({ width: document.body.getBoundingClientRect().width, height: window.innerHeight }));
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
  await expect(stable.getByRole('region', { name: 'Recent plays' })).toContainText(`Flyout to ${glove?.position} ${glove?.name}`);

  const skipped = await context.newPage();
  await skipped.route('**/api/exhibition', (route) => route.fulfill({ json: {
    ...game, events: [], snapshot: { ...final, result: { ...final.result, home: {
      ...final.result.home, runs: 4, innings: [0, 0, 0, 0, 0, 0, 0, 4, null],
    } } },
  } }));
  await skipped.goto('/exhibition');
  await expect(skipped.getByRole('table', { name: 'Line score' }).getByTitle('Half inning skipped')).toHaveText('X');
});

async function visualizationPositions(page: Page) {
  return Promise.all([
    page.locator('svg.diamond').boundingBox(), page.locator('svg.zone-chart').boundingBox(),
    page.getByRole('region', { name: 'Ball in play' }).boundingBox(),
  ]);
}

async function expectSameCenter(first: Locator, second: Locator) {
  await expect(first).toBeVisible();
  const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
  if (!a || !b) throw new Error('Expected both field markers to be visible.');
  const offset = Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2);
  expect(offset).toBeLessThan(1);
}

async function expectAlignedFlight(page: Page, destination: 'catcher' | 'first' | 'second') {
  await expect(page.locator('.ball-motion circle')).toBeVisible();
  const distances = await page.locator('svg.diamond').evaluate((element, target) => {
    const svg = element as unknown as SVGSVGElement;
    const ball = svg.querySelector('.ball-motion circle');
    const motion = svg.querySelector<SVGAnimationElement>('.ball-motion animateMotion');
    const mound = svg.querySelector('ellipse.field-dirt');
    const plate = svg.querySelector('.home-plate');
    const expected = target === 'catcher'
      ? svg.querySelector('[data-position="C"] circle')
      : svg.querySelectorAll('.base')[target === 'first' ? 0 : 1];
    if (!ball || !motion || !mound || !plate || !expected) throw new Error('Missing SVG flight geometry.');

    const center = (target: Element) => {
      const bounds = target.getBoundingClientRect();
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    };
    const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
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
