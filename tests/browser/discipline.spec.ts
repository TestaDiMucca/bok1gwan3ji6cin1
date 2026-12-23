import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('shows confirmed discipline publicly and keeps evidence and editing in management', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-discipline-ui-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 97, preset: 'short' });
  const season = readSeason(db)!;
  db.prepare('UPDATE seasons SET playback_paused=1').run();
  const player = db
    .prepare(
      `SELECT r.id,r.team_id FROM club_roster r JOIN players p ON p.id=r.id
    WHERE p.public_known=1 AND r.role='batter' ORDER BY r.id LIMIT 1`,
    )
    .get()!;
  const game = db
    .prepare('SELECT id FROM scheduled_games WHERE season_id=? LIMIT 1')
    .get(season.id)!;
  db.prepare('UPDATE discipline_tendencies SET tactics=\'["signStealing"]\' WHERE player_id=?').run(
    player.id,
  );
  db.prepare(
    `INSERT INTO discipline_cases(id,game_id,actor_id,actor_kind,tactic,season_id,team_id,confirmed_at,games,evidence)
    VALUES(?,?,?,'player','pineTar',?,?,1,2,'{"private":"review detail"}')`,
  ).run('case', game.id, player.id, season.id, player.team_id);
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/player/${player.id}`);
    await expect(page.locator('h1').getByRole('img', { name: 'Suspended' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Discipline' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Prohibited tactics' })).toHaveCount(0);
    expect(
      (await page.request.get(`${url}/api/players/discipline?ids=${player.id}`)).status(),
    ).toBe(403);
    await expect(page.getByText('Review evidence')).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('heading', { name: 'Discipline' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.goto(`${url}/league/teams/${player.team_id}?tab=roster`);
    const suspended = page.getByRole('table', { name: 'Suspended players' });
    await expect(suspended).toBeVisible();
    await expect(suspended.getByRole('img', { name: 'Suspended' })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(suspended).toBeVisible();
    await page.goto(`${url}/manage/teams/${player.team_id}/players/${player.id}`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByLabel('New password').fill('discipline test password');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByLabel('New password')).toHaveCount(0);
    await page.goto(`${url}/player/${player.id}`);
    const badge = page.getByRole('img', { name: 'Prohibited tactics' });
    await expect(badge).toBeVisible();
    await badge.focus();
    await expect(page.getByRole('tooltip')).toContainText('Sign stealing');
    await page.goto(`${url}/manage/teams/${player.team_id}/players/${player.id}`);
    await page.getByText('Review evidence').click();
    await expect(page.getByText(/review detail/)).toBeVisible();
    await page.getByRole('button', { name: 'Edit Skills and traits' }).click();
    const dialog = page.getByRole('dialog', { name: 'Skills and traits' });
    await dialog.getByRole('button', { name: 'Options' }).click();
    await expect(dialog.getByLabel('Prohibited tactics')).toBeVisible();
    await dialog.getByLabel('Prohibited tactics').focus();
    await page.keyboard.press('Enter');
    const option = page.getByRole('menuitemcheckbox', { name: 'Sign stealing' });
    if ((await option.getAttribute('aria-checked')) === 'true') await option.click();
    await option.click();
    await dialog.getByLabel('Prohibited tactics').click();
    await expect(page.getByRole('menu', { name: 'Prohibited tactics' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(
        () =>
          JSON.parse(
            String(
              db
                .prepare('SELECT tactics FROM discipline_tendencies WHERE player_id=?')
                .get(player.id)?.tactics,
            ),
          ) as string[],
      )
      .toContain('signStealing');
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
