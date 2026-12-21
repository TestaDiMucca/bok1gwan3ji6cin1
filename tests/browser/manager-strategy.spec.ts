import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague, readTeamRoster } from '#server/baseball/league/repository';
import { readSeasonManager } from '#server/baseball/league/managers/assignments';
import type { ManagerWorkingPlan } from '#models/league/manager-strategy';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { hashPassword } from '#server/application/management/passwords';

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
    const teamId = String(assignment.team_id);
    const seasonId = String(assignment.season_id);
    const roster = readTeamRoster(db, teamId)!;
    const currentManager = readSeasonManager(db, seasonId, teamId)!;
    const baselineLineup = roster.lineup.map(({ id, position }) => ({ id, position }));
    const baselineRotation = roster.rotation.map(({ id }) => id);
    const modified: ManagerWorkingPlan = {
      version: 1,
      baseline: JSON.stringify([
        baselineLineup.map(({ id, position }) => [id, position]),
        baselineRotation,
      ]),
      managerId: currentManager.id,
      managerRevision: currentManager.revision ?? 0,
      workingRevision: 0,
      completedGames: 3,
      lineup: [...baselineLineup].reverse(),
      rotation: [...baselineRotation].reverse(),
      nextDue: [...baselineRotation].reverse(),
      changedAt: { [baselineLineup[0].id]: 2 },
      pitchingEvidence: {
        [baselineRotation[0]]: {
          starts: 1,
          batters: 4,
          outs: 3,
          runs: 1,
          walks: 0,
          strikeouts: 1,
          homeRuns: 0,
          pitches: 15,
        },
      },
    };
    db.prepare('INSERT INTO manager_working_plans(season_id,team_id,plan) VALUES(?,?,?)').run(
      seasonId,
      teamId,
      JSON.stringify(modified),
    );
    await page.goto(`${url}/manage/teams/${teamId}`);
    await page.getByRole('button', { name: /Edit roster/i }).click();
    const reset = page.getByRole('button', { name: 'Reset manager plan', exact: true });
    await expect(reset).toBeVisible();
    const resetResponse = page.waitForResponse((response) =>
      response.url().includes('/manager-plan/reset'),
    );
    page.once('dialog', (dialog) => void dialog.accept());
    await reset.click();
    expect((await resetResponse).status()).toBe(200);
    const saved = JSON.parse(
      String(
        db
          .prepare('SELECT plan FROM manager_working_plans WHERE season_id=? AND team_id=?')
          .get(seasonId, teamId)!.plan,
      ),
    ) as ManagerWorkingPlan;
    expect(saved).toMatchObject({
      completedGames: 3,
      workingRevision: 1,
      lineup: baselineLineup,
      rotation: baselineRotation,
      nextDue: baselineRotation,
      changedAt: {},
    });
    expect(saved.pitchingEvidence).toBeUndefined();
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
