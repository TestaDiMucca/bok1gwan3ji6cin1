import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { openOffseason } from '#server/baseball/offseason/windows/repository';
import { hashPassword } from '#server/application/management/passwords';

test('controls one paused offseason round by keyboard and keeps controls mounted during refresh', async ({
  page,
}) => {
  const directory = mkdtempSync(join(tmpdir(), 'offseason-browser-'));
  const db = openLeagueDatabase(directory);
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    initializeLeague(db, {
      seed: 71,
      preset: 'short',
      mode: 'real-time',
      openingDate: '2099-01-01',
    });
    db.exec(
      "UPDATE player_contracts SET seasons=5; INSERT INTO season_playoffs VALUES('continental-1','[]','north-1')",
    );
    inTransaction(db, () => openOffseason(db, 'continental-1', Date.now()));
    db.exec('UPDATE offseason_windows SET paused=1');
    db.prepare(
      "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','admin',?,'admin',0)",
    ).run(await hashPassword('offseason browser password'));
    app = buildApp({
      dataDirectory: directory,
      webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
    });
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    await page.goto(`${url}/manage/leagues/continental`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('offseason browser password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const controls = page.getByRole('region', { name: 'Offseason', exact: true });
    await expect(controls).toBeVisible();
    await expect(controls.getByRole('status').first()).toContainText('Round 0 of 3');
    const advance = controls.getByRole('button', { name: 'Advance one round' });
    await advance.focus();
    await page.keyboard.press('Enter');
    await expect(controls.getByRole('status').first()).toContainText('Round 1 of 3');
    await expect(advance).toBeFocused();
    await expect(controls.getByRole('status').first()).toContainText('Paused');
    await controls.getByRole('button', { name: 'Resume market' }).click();
    await expect(controls.getByRole('button', { name: 'Pause market' })).toBeVisible();
    await controls.getByRole('button', { name: 'Pause market' }).click();
    await expect(controls.getByRole('button', { name: 'Resume market' })).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('region', { name: 'Offseason' }).getByRole('status').first(),
    ).toContainText('Round 1 of 3');
    expect(db.prepare('SELECT count(*) AS n FROM seasons').get()!.n).toBe(1);
  } finally {
    await page.close();
    await app?.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
