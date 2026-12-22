import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('park factors, statistics and club outlook use accessible controls', async ({
  page,
}, info) => {
  test.setTimeout(90000);
  const directory = mkdtempSync(join(tmpdir(), 'baseball-public-stats-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short', mode: 'real-time', openingDate: '2099-01-01' });
  const park = String(db.prepare("SELECT park_id FROM teams WHERE id='north-1'").get()!.park_id);
  const summary = {
    batting: {
      g: 10,
      pa: 100,
      ab: 90,
      h: 20,
      hr: 2,
      doubles: 4,
      triples: 1,
      bb: 10,
      hbp: 0,
      sf: 0,
      tb: 32,
      r: 10,
    },
    battingMissing: {},
    pitching: {},
    pitchingMissing: {},
  };
  const insert = db.prepare('INSERT INTO park_team_stats VALUES(?,?,?,?,?,?,?)');
  for (const [venue, revision, team] of [
    [park, 1, 'north-1'],
    [park, 2, 'north-1'],
    ['other', 1, 'north-2'],
  ] as const)
    insert.run(
      'continental-1',
      venue,
      revision,
      team,
      10,
      JSON.stringify(summary),
      JSON.stringify(summary),
    );
  const batting = {
    g: 10,
    pa: 40,
    ab: 35,
    h: 12,
    doubles: 2,
    triples: 0,
    hr: 2,
    bb: 5,
    hbp: 0,
    sf: 0,
    tb: 20,
    sb: 0,
    cs: 0,
  };
  db.prepare("INSERT INTO stats_player_totals VALUES(?,'regular',?,?,?,?,?,'{}')").run(
    'continental-1',
    'north-1',
    'north-1-b1',
    JSON.stringify(batting),
    '{}',
    '{}',
  );
  db.prepare("INSERT INTO stats_team_totals VALUES(?,'regular',?,10,?,'{}','{}','{}')").run(
    'continental-1',
    'north-1',
    JSON.stringify(batting),
  );
  db.prepare('INSERT INTO park_player_stats VALUES(?,?,?,?,?,?,?)').run(
    'continental-1',
    park,
    2,
    'north-1',
    'north-1-b1',
    JSON.stringify(batting),
    '{}',
  );
  db.prepare('INSERT INTO public_role_stats VALUES(?,?,?,?,?,?)').run(
    'continental-1',
    'north-1',
    'north-1-b1',
    10,
    10,
    10,
  );
  for (const [id, team, venue, revision, er] of [
    ['north-1-p1', 'north-1', park, 2, 1],
    ['north-2-p1', 'north-2', 'other', 1, 3],
  ] as const) {
    const pitching = JSON.stringify({ g: 1, outs: 18, er });
    db.prepare("INSERT INTO stats_player_totals VALUES(?,'regular',?,?,'{}',?,'{}','{}')").run(
      'continental-1',
      team,
      id,
      pitching,
    );
    db.prepare('INSERT INTO park_pitcher_stats VALUES(?,?,?,?,?,?,?)').run(
      'continental-1',
      venue,
      revision,
      team,
      id,
      pitching,
      '{}',
    );
  }
  db.exec('UPDATE stats_progress SET ready=1');
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${url}/worlds/default/parks/${encodeURIComponent(park)}`);
    const panel = page.getByRole('heading', { name: 'Park factors' });
    await expect(panel).toBeVisible();
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('*')]
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
        .slice(0, 15)
        .map((el) => [el.tagName, el.className, Math.round(el.getBoundingClientRect().right)]),
    );
    expect(overflow).toEqual([]);
    const scope = page.getByRole('combobox', { name: 'League, season and revision' });
    await scope.focus();
    await scope.selectOption({ index: 1 });
    await expect(scope).toBeFocused();
    await expect(page).toHaveURL(/factorScope=/);
    const selected = await scope.inputValue();
    await page.reload();
    await expect(scope).toHaveValue(selected);
    await page.getByText('Method and revision history').click();
    await expect(
      page.getByRole('heading', { name: 'Park history across revisions' }),
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath('park.png') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(
      `${url}/worlds/default/stats?discipline=hitting&sort=opsPlus&pool=qualified&league=continental`,
    );
    await expect(
      page.getByRole('columnheader', { name: 'Sort by Park-adjusted on-base plus slugging' }),
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath('stats.png') });
    await page.getByRole('switch', { name: 'Extra stats' }).click();
    await expect(page).not.toHaveURL(/sort=opsPlus/);
    await page.goto(
      `${url}/worlds/default/stats?discipline=pitching&sort=eraPlus&league=continental`,
    );
    await expect(
      page.getByRole('columnheader', { name: /Sort by Park-adjusted earned run average/ }),
    ).toBeVisible();
    await page.getByRole('switch', { name: 'Extra stats' }).click();
    await expect(page).not.toHaveURL(/sort=eraPlus/);
    await page.goto(`${url}/worlds/default/players/north-1-p1`);
    await page.getByRole('switch', { name: 'Extra stats' }).click();
    await expect(page.getByText('ERA+', { exact: true }).first()).toBeVisible();
    await page.goto(`${url}/worlds/default/players/north-1-b1`);
    await expect(page.getByRole('heading', { name: 'Player value' })).toBeVisible();
    expect(
      (
        await page.request.get(`${url}/api/worlds/default/manage/teams/north-1/financial-outlook`)
      ).status(),
    ).toBe(401);
    await page.goto(`${url}/worlds/default/manage/teams/north-1`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('financial outlook browser password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('heading', { name: 'Financial outlook' })).toBeVisible();
    await page.getByRole('heading', { name: 'Financial outlook' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('finance.png') });
    await expect(
      page.getByRole('table', { name: 'Financial outlook' }).getByRole('row'),
    ).toHaveCount(6);
    await page.getByRole('button', { name: 'Edit Club budget' }).click();
    const dialog = page.getByRole('dialog', { name: 'Club budget' });
    await dialog.getByLabel('Funding action').selectOption({ label: 'Manual' });
    await dialog.getByLabel('Annual budget').fill('1234');
    await dialog.getByLabel('Reason for change').fill('Verify outlook refresh');
    await dialog.getByRole('button', { name: 'Update funding' }).click();
    await dialog.getByRole('button', { name: 'Close editor' }).click();
    await expect(page.locator('.financial-outlook')).toContainText('1,234');
  } finally {
    app.server.closeAllConnections();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
