import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { hashPassword } from '#server/application/management/passwords';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

test('admin generates, steps, inspects and finishes an isolated offseason', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-simulator-browser-'));
  const password = 'offseason simulator browser password';
  const previousEnvironment = process.env.NODE_ENV;
  const previousPort = process.env.PORT;
  let app: ReturnType<typeof buildApp> | undefined;
  let vite: Awaited<ReturnType<typeof createServer>> | undefined;

  try {
    const db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 71, preset: 'short' });
    db.prepare(
      "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('sim-admin','sim-admin',?,'admin',0)",
    ).run(await hashPassword(password));
    db.close();

    process.env.NODE_ENV = 'test';
    app = buildApp({ dataDirectory: directory });
    const apiUrl = await app.listen({ port: 0, host: '127.0.0.1' });
    process.env.PORT = new URL(apiUrl).port;
    vite = await createServer({ server: { port: 0, strictPort: false } });
    await vite.listen();
    const address = vite.httpServer?.address();
    if (!address || typeof address === 'string') throw new Error('Vite did not bind a test port.');

    await page.goto(`http://127.0.0.1:${address.port}/admin`);
    await page.getByLabel('Username').fill('sim-admin');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Other tools' })).toBeVisible();
    await page.getByRole('link', { name: 'Offseason simulator' }).click();
    await expect(page.getByRole('heading', { name: 'Offseason simulator' })).toBeVisible();

    await page.getByRole('button', { name: 'Configure run' }).click();
    await expect(page.getByRole('dialog', { name: 'Run setup' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Two standalone leagues' })).toHaveCount(1);
    await expect(page.getByLabel('Record bounded decision traces')).not.toBeChecked();
    await page.getByLabel('Unsigned pool').fill('1');
    await page.getByText('Advanced fixture options').click();
    await expect(page.getByLabel('Average fixed roster (%)')).toHaveValue('90');
    await page.getByLabel('Expiring contracts').fill('1');
    await page.getByLabel('Record bounded decision traces').check();
    await page.getByRole('button', { name: 'Generate run' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const status = page.getByTestId('simulator-run-status');
    await expect(status).toContainText('Ready');

    await page.getByRole('button', { name: 'Step one round' }).click();
    await expect(status).toContainText('Round: 1');
    await page.getByRole('tab', { name: 'Decision inspector' }).click();
    await expect(page.getByLabel('Club')).toBeVisible();
    await expect(page.getByLabel('Round')).toBeVisible();
    await expect(page.getByLabel('Player')).toBeVisible();
    await expect(page.getByTestId('simulator-decision-details')).toBeVisible();

    await page.getByRole('tab', { name: 'Run setup' }).click();
    await page.getByRole('button', { name: 'Replay saved trace' }).click();
    await expect(status).toContainText('Replay saved trace');
    await page.getByRole('button', { name: 'Return to run controls' }).click();
    await expect(status).toContainText('Run · Seed');

    await page.getByRole('button', { name: 'Run to completion' }).click();
    await expect(status).toContainText(/Complete|Blocked/, { timeout: 120_000 });
    if (await status.getByText('Blocked', { exact: true }).count()) {
      await expect(page.getByRole('alert')).not.toBeEmpty();
    } else {
      await expect(page.getByTestId('simulator-completion-summary')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Offseason moves' })).toBeVisible();
      const moveGroup = page.locator('.simulator-completion-move-group').first();
      if (await moveGroup.count()) {
        await expect(moveGroup.locator('summary')).toContainText(/\(\d+\)/);
        await expect(moveGroup).not.toHaveAttribute('open', '');
        await moveGroup.locator('summary').click();
        await expect(moveGroup).toHaveAttribute('open', '');
      }
      await expect(page.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
      await expect(page.locator('.simulator-team-tier').first()).toContainText(
        /(Sun|Earth|Moon) tier/,
      );
      await expect(page.locator('.simulator-team-summary-metrics').first()).toContainText(
        'Signings',
      );
      await page.locator('.simulator-team-summary').first().hover();
      await expect(page.getByRole('tooltip')).toContainText('fixed contracts');
      await expect(page.getByRole('tooltip')).toContainText('Budget');
      await expect(page.getByRole('tooltip')).toContainText('Batter need');
      await expect(page.getByRole('tooltip')).toContainText('Front-office traits');
    }
    await page.getByRole('button', { name: 'Cancel and reset run' }).click();
    await expect(
      page.getByText('Generate a disposable run to inspect offseason decisions.'),
    ).toBeVisible();
  } finally {
    await vite?.close();
    await app?.close();
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
    if (previousPort === undefined) delete process.env.PORT;
    else process.env.PORT = previousPort;
    rmSync(directory, { recursive: true, force: true });
  }
});
