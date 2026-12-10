import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { hashPassword } from '#server/management/passwords';

test('shows the four manager counters and preserves frozen trait values during identity editing', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'manager-strategy-browser-')),
    db = openLeagueDatabase(directory);
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    initializeLeague(db, {
      seed: 71,
      preset: 'short',
      mode: 'real-time',
      openingDate: '2099-01-01',
    });
    const assignment = db
      .prepare('SELECT season_id,team_id,manager_id FROM season_managers LIMIT 1')
      .get()!;
    const id = String(assignment.manager_id),
      traits = db.prepare('SELECT traits FROM managers WHERE id=?').get(id)!.traits;
    db.prepare(
      `INSERT INTO manager_stats(season_id,team_id,manager_id,phase,games,wins,losses,opening_changes,tactical_moves,substitutions,mandatory_changes,lineup_changes,rotation_changes) VALUES(?,?,?,'regular',1,1,0,0,2,4,0,3,1)`,
    ).run(assignment.season_id, assignment.team_id, id);
    db.prepare(
      "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
    ).run(await hashPassword('manager strategy password'));
    app = buildApp({
      dataDirectory: directory,
      webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
    });
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/managers/${id}`);
    for (const label of ['Lineup changes', 'Rotation changes', 'Substitutions', 'In-game tactics'])
      await expect(
        page.getByRole('columnheader', { name: label, exact: true }).first(),
      ).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'Win %', exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'Mandatory changes', exact: true }),
    ).toHaveCount(0);
    const career = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Career record', exact: true }) });
    const headings = await career.locator('thead tr th').allTextContents();
    expect(headings.indexOf('Win %')).toBe(headings.indexOf('L') + 1);
    await expect(
      career
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: 'Regular season', exact: true }) }),
    ).toContainText('3');
    await expect(
      career
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: 'Regular season', exact: true }) }),
    ).toContainText('1.000');
    await page.goto(`${url}/manage/managers/${id}`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('manager strategy password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Edit Manager', exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill('Strategy Manager');
    await page.getByRole('button', { name: 'Save changes', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { name: 'Strategy Manager', exact: true }),
    ).toBeVisible();
    expect(db.prepare('SELECT traits FROM managers WHERE id=?').get(id)!.traits).toBe(traits);
    await page.goto(`${url}/teams/${assignment.team_id}`);
    const manager = page.getByRole('region', { name: 'Manager', exact: true });
    for (const label of ['Lineup changes', 'Rotation changes', 'Substitutions', 'In-game tactics'])
      await expect(manager.getByRole('rowheader', { name: label, exact: true })).toBeVisible();
  } finally {
    await page.close();
    await app?.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
