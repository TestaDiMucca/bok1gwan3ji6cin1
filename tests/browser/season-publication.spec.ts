import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { hashPassword } from '#server/application/management/passwords';

for (const mode of ['monthly', 'real-time', 'constant'] as const) {
  test(`${mode} scheduling previews before confirmation and shows next game with retraction`, async ({
    page,
  }, testInfo) => {
    const directory = mkdtempSync(join(tmpdir(), 'publication-browser-'));
    const db = openLeagueDatabase(directory);
    let app: ReturnType<typeof buildApp> | undefined;
    try {
      initializeLeague(db, {
        seed: 71,
        preset: 'short',
        mode,
        openingDate:
          mode === 'constant' ? undefined : mode === 'monthly' ? '2099-01' : '2099-04-15',
      });
      db.exec(
        "UPDATE world_cities SET host_override='topLevel'; UPDATE player_contracts SET seasons=5",
      );
      db.prepare(
        "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
      ).run(await hashPassword('publication browser password'));
      app = buildApp({
        dataDirectory: directory,
        webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
      });
      const url = await app.listen({ port: 0, host: '127.0.0.1' });
      await page.goto(`${url}/manage/leagues/continental`);
      await page.getByLabel('Username').fill('admin');
      await page.getByLabel('Password', { exact: true }).fill('publication browser password');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      const scheduling = page
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: 'Scheduling', exact: true }) });
      const schedule = scheduling.getByRole('button', { name: 'Schedule season', exact: true });
      await expect(schedule).toHaveCount(0);
      await expect(scheduling.getByText(/^Next game:/)).toBeVisible();
      await expect(
        scheduling.getByRole('button', { name: 'Preview calendar', exact: true }),
      ).toHaveCount(0);
      await scheduling
        .getByRole('button', { name: 'Retract scheduled season', exact: true })
        .click();
      const retract = page.getByRole('dialog', { name: 'Retract scheduled season' });
      await retract.getByRole('button', { name: 'Retract scheduled season', exact: true }).click();
      await expect(retract).toHaveCount(0);
      await expect(schedule).toBeEnabled();
      await expect(scheduling.getByText(/^Next game:/)).toHaveCount(0);
      expect(db.prepare('SELECT count(*) AS n FROM seasons').get()!.n).toBe(0);
      await schedule.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Choose the season calendar' });
      if (mode !== 'constant') {
        await expect(dialog.getByRole('button', { name: /This (month|year)/ })).toContainText(
          'Simulate to today',
        );
        if (mode === 'monthly')
          await dialog.screenshot({ path: testInfo.outputPath('calendar-options.png') });
        await dialog.getByRole('button', { name: /Next (month|year)/ }).click();
      }
      await expect(dialog.getByRole('table')).toBeVisible();
      if (mode === 'monthly')
        await dialog.screenshot({ path: testInfo.outputPath('calendar-preview.png') });
      await expect(
        dialog.getByRole('button', { name: 'Confirm scheduling', exact: true }),
      ).toBeEnabled();
      expect(db.prepare('SELECT count(*) AS n FROM seasons').get()!.n).toBe(0);
      expect(db.prepare('SELECT count(*) AS n FROM season_publication_requests').get()!.n).toBe(0);
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(schedule).toBeFocused();
      expect(db.prepare('SELECT count(*) AS n FROM seasons').get()!.n).toBe(0);
      await schedule.click();
      if (mode !== 'constant')
        await dialog.getByRole('button', { name: /Next (month|year)/ }).click();
      await expect(dialog.getByRole('table')).toBeVisible();
      await dialog.getByRole('button', { name: 'Confirm scheduling', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(schedule).toHaveCount(0);
      await expect(scheduling.getByText(/^Next game:/)).toBeVisible();
      await expect(
        scheduling.getByRole('button', { name: 'Retract scheduled season', exact: true }),
      ).toBeEnabled();
      expect(db.prepare('SELECT count(*) AS n FROM seasons').get()!.n).toBe(1);
      await page.reload();
      await expect(schedule).toHaveCount(0);
      await expect(scheduling.getByText(/^Next game:/)).toBeVisible();
      if (mode !== 'constant') {
        db.exec("UPDATE seasons SET started_at=1 WHERE id='continental-1'");
        await page.reload();
        await expect(schedule).toBeEnabled();
        await schedule.click();
        await dialog.getByRole('button', { name: /Next (month|year)/ }).click();
        await expect(dialog.getByRole('table')).toBeVisible();
        expect(
          db
            .prepare("SELECT count(*) AS n FROM season_publication_requests WHERE state='queued'")
            .get()!.n,
        ).toBe(0);
        await dialog.getByRole('button', { name: 'Confirm scheduling', exact: true }).click();
        await expect(page.getByText(/Season queued ·/)).toBeVisible();
        expect(db.prepare('SELECT count(*) AS n FROM seasons').get()!.n).toBe(1);
        await expect(schedule).toHaveCount(0);
        await page.getByRole('button', { name: 'Cancel queued publication', exact: true }).click();
        await expect(schedule).toBeEnabled();
      }
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      await page.close();
      await app?.close();
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
}
