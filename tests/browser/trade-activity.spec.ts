import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildApp } from '#server/app';
import { createMarketFixture, openCompletedMarketSeason } from '#server/baseball/offseason/fixtures/market';
import { inTransaction } from '#server/infrastructure/storage/database';
import { settleTrade, tradeClub } from '#server/baseball/offseason/trades/settlement';
import { tradePolicy } from '#data/offseason/trade-policy';

test('a committed farm trade appears in public activity and player history', async ({ page }) => {
  const directory = mkdtempSync(join(tmpdir(), 'trade-activity-browser-'));
  const db = createMarketFixture(directory);
  db.exec("UPDATE player_contracts SET seasons=3 WHERE status='active'");
  const season = openCompletedMarketSeason(db);
  db.exec("UPDATE offseason_windows SET phase='market',round=0,paused=0,next_due=0");
  db.exec('UPDATE club_budgets SET annual_budget=10000');
  const find = db.prepare(`SELECT p.id,p.revision FROM players p
    JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE c.team_id=? AND p.role='batter' AND c.seasons>=2 AND
      ((?=1 AND m.team_id<>c.team_id) OR (?=0 AND m.team_id=c.team_id AND m.slot>9))
    ORDER BY p.id LIMIT 1`);
  const a = find.get('north-1', 1, 1)!;
  const b = find.get('south-1', 0, 0)!;
  db.prepare('UPDATE players SET public_known=0 WHERE id=?').run(a.id);
  inTransaction(db, () =>
    settleTrade(
      db,
      {
        key: 'browser-trade',
        a: tradeClub(db, 'north-1', season)!,
        b: tradeClub(db, 'south-1', season)!,
        fromA: [String(a.id)],
        fromB: [String(b.id)],
        playerRevisions: { [String(a.id)]: Number(a.revision), [String(b.id)]: Number(b.revision) },
        evidence: { policy: tradePolicy.version, gainA: 100, gainB: 100, privateBudget: 10000 },
      },
      10,
    ),
  );
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    maintenanceMode: true,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  try {
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    await page.goto(`${url}/league/schedule?panel=hot-stove`);
    const activity = page.getByRole('region', { name: 'Transactions' });
    const row = activity.getByRole('row').filter({ hasText: 'Trade' });
    await expect(row).toHaveCount(1);
    await expect(row.getByRole('link')).toHaveCount(6);
    const response = await page.request.get(`${url}/api/league/transactions`);
    expect(JSON.stringify(await response.json())).not.toContain('privateBudget');
    await row.getByRole('link').first().click();
    await expect(page.getByRole('heading', { name: 'Contract history' })).toBeVisible();
    await page.getByRole('button', { name: 'Past transactions' }).click();
    await expect(page.getByText('Trade', { exact: true })).toBeVisible();
  } finally {
    await page.context().close();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
