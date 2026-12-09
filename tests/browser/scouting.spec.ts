import { expect, test } from '@playwright/test';
import type { PlayerDirectory, WorldPlayer } from '#models/player-directory';
import type { ScoutingReport } from '#models/scouting';

test('world and league player reports show grades, samples and responsive performance tables', async ({
  page,
  request,
}, testInfo) => {
  const directory = (await (await request.get('/api/players?letter=A')).json()) as PlayerDirectory;
  const card = directory.entries.find(({ team }) => team)!;
  const player = (await (await request.get(`/api/players/${card.id}`)).json()) as WorldPlayer;
  expect(player.career).toBeDefined();
  const report: ScoutingReport = {
    seasonId: 'continental-1',
    leagueId: card.team!.leagueId!,
    games: 10,
    updatedAt: Date.parse('2026-12-08T17:00:00Z'),
    total: { status: 'ready', percentile: 95, grade: 'A' },
    batting: { status: 'ready', percentile: 80, grade: 'B' },
    fielding: { status: 'unavailable' },
    pitching: { status: 'insufficient' },
  };
  const career = { ...player.career!, scouting: report, scoutingGrade: 'A' as const };
  await page.route(`**/api/players/${card.id}`, (route) =>
    route.fulfill({ json: { ...player, career } }),
  );
  await page.route(`**/api/leagues/${card.team!.leagueId}/players/${card.id}/career*`, (route) =>
    route.fulfill({ json: career }),
  );
  await page.clock.install({ time: new Date('2026-12-08T18:00:00Z') });
  for (const path of [
    `/players/${card.id}`,
    `/leagues/${card.team!.leagueId}/players/${card.id}`,
  ]) {
    await page.goto(path);
    const section = page.getByRole('region', { name: 'Grading' });
    await expect(section.getByRole('heading', { name: 'Grading' })).toHaveCount(0);
    const gradingBounds = await section.boundingBox();
    const chartBounds = await page.locator('.scouting-chart').boundingBox();
    expect(Math.abs(gradingBounds!.y - chartBounds!.y)).toBeLessThan(1);
    const traits = page.locator('.scouting-scores');
    await expect(traits.getByRole('columnheader', { name: 'Trait', exact: true })).toBeVisible();
    await expect(traits.getByRole('columnheader', { name: 'Rating', exact: true })).toBeVisible();
    const traitHeader = await traits.locator('thead').boundingBox();
    const gradeHeader = await section.locator('thead').boundingBox();
    expect(Math.abs(traitHeader!.y - gradeHeader!.y)).toBeLessThan(1);
    for (let row = 0; row < 4; row++) {
      const traitRow = await traits.locator('tbody tr').nth(row).boundingBox();
      const gradeRow = await section.locator('tbody tr').nth(row).boundingBox();
      expect(Math.abs(traitRow!.y - gradeRow!.y)).toBeLessThan(1);
      expect(Math.abs(traitRow!.height - gradeRow!.height)).toBeLessThan(1);
      expect(traitRow!.height).toBeLessThanOrEqual(44);
    }
    const updated = section.getByText('Updated 1 hour ago');
    await expect(updated).toBeVisible();
    expect(
      await section.evaluate((element) => {
        const table = element.querySelector('table')!;
        const time = element.querySelector('time')!;
        return Boolean(table.compareDocumentPosition(time) & Node.DOCUMENT_POSITION_FOLLOWING);
      }),
    ).toBe(true);
    await expect(section.locator('time')).toHaveAttribute('datetime', '2026-12-08T17:00:00.000Z');
    await expect(section).not.toContainText('Through 10 regular-season league games');
    await expect(section).not.toContainText('Compared with qualifying players');
    await expect(section.getByRole('row', { name: 'Total 95% A' })).toBeVisible();
    await expect(section.getByRole('row', { name: 'Fielding Unavailable' })).toBeVisible();
    await expect(section.getByRole('row', { name: 'Pitching Insufficient data' })).toBeVisible();
    await expect(
      page.getByRole('img', { name: 'Five scouting traits rated from 1 to 10. A 5 is average.' }),
    ).toBeVisible();
    if (path.startsWith('/players/'))
      await page.screenshot({ path: testInfo.outputPath('scouting-wide.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    const narrowTraits = await traits.boundingBox();
    const narrowGrading = await section.boundingBox();
    expect(narrowGrading!.y).toBeGreaterThanOrEqual(narrowTraits!.y + narrowTraits!.height);
    if (path.startsWith('/players/'))
      await page.screenshot({ path: testInfo.outputPath('scouting-narrow.png'), fullPage: true });
    await page.setViewportSize({ width: 820, height: 900 });
    const tabletTraits = await traits.boundingBox();
    const tabletGrading = await section.boundingBox();
    expect(tabletGrading!.y).toBeGreaterThanOrEqual(tabletTraits!.y + tabletTraits!.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      820,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('A');
    await page.setViewportSize({ width: 1280, height: 900 });
  }
});
