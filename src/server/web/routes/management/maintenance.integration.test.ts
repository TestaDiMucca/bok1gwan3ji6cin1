import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import { createSession, currentSession } from '#server/application/management/accounts';
import { createMarketFixture, openCompletedMarketSeason } from '#server/baseball/offseason/fixtures/market';
import { applyOffseasonWrite } from '#server/baseball/offseason/market/repository';
import { closeClubFinance } from '#server/baseball/offseason/finance/maintenance';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import {
  compactMarketHistory,
  marketRetentionCandidates,
} from '#server/baseball/offseason/market/retention';

it('restricts private maintenance and backs up before compacting a completed tick', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-maintenance-route-'));
  const db = createMarketFixture(directory);
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    openCompletedMarketSeason(db);
    for (let step = 0; step < 1000; step++) {
      inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: 30000 }));
      if (db.prepare('SELECT state FROM offseason_ticks WHERE id=1').get()?.state === 'done') break;
    }
    inTransaction(db, () => closeClubFinance(db, 'north-1', 'test-closure', 10));
    db.exec(
      "INSERT INTO accounts(id,username,password_hash,role,must_change) VALUES('admin','host','hash','admin',0),('editor','editor','hash','editor',0)",
    );
    function headers(id: string) {
      const token = createSession(db, { id } as Parameters<typeof createSession>[1]);
      return {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        cookie: `baseball_session=${token}`,
        'x-csrf-token': currentSession(db, token)!.csrf,
      };
    }
    const admin = headers('admin');
    const editor = headers('editor');
    db.close();
    app = buildApp({ dataDirectory: directory, maintenanceMode: true });
    const retention = '/api/manage/admin/market-retention';
    const audit = '/api/manage/closures/finance/north-1';
    for (const url of [retention, audit]) {
      expect((await app.inject(url)).statusCode).toBe(401);
      expect((await app.inject({ url, headers: editor })).statusCode).toBe(403);
    }
    const ledger = await app.inject({ url: audit, headers: admin });
    expect(ledger.statusCode).toBe(200);
    expect(ledger.headers['cache-control']).toBe('no-store');
    expect(ledger.json()).toMatchObject({
      teamId: 'north-1',
      ledger: { budget: { team_id: 'north-1' } },
    });
    for (const denied of [undefined, editor]) {
      const response = await app.inject({
        method: 'POST',
        url: retention,
        headers: denied,
        payload: { confirmation: 'COMPACT' },
      });
      expect(response.statusCode).toBe(denied ? 403 : 401);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: retention,
          headers: admin,
          payload: { confirmation: 'wrong' },
        })
      ).statusCode,
    ).toBe(400);
    const preview = await app.inject({ url: retention, headers: admin });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().count).toBeGreaterThan(128);
    const compact = await app.inject({
      method: 'POST',
      url: retention,
      headers: admin,
      payload: { confirmation: 'COMPACT' },
    });
    expect(compact.statusCode).toBe(200);
    expect(compact.json().compacted).toBe(128);
    expect(compact.json().remaining.count).toBe(preview.json().count - 128);
    const backupName = String(compact.json().backup);
    expect(backupName).toMatch(/\.sqlite$/);
    const backupPath = readdirSync(directory, { recursive: true })
      .map(String)
      .find((path) => path.endsWith(backupName));
    expect(backupPath).toBeDefined();
    using backup = new DatabaseSync(join(directory, backupPath!), { readOnly: true });
    expect(marketRetentionCandidates(backup)).toEqual(preview.json());
    const restoredDirectory = join(directory, 'restored');
    mkdirSync(restoredDirectory);
    copyFileSync(join(directory, backupPath!), join(restoredDirectory, 'world.sqlite'));
    using restored = openLeagueDatabase(restoredDirectory);
    expect(marketRetentionCandidates(restored)).toEqual(preview.json());
    expect(inTransaction(restored, () => compactMarketHistory(restored))).toBe(128);
    const next = await app.inject({
      method: 'POST',
      url: retention,
      headers: admin,
      payload: { confirmation: 'COMPACT' },
    });
    expect(next.statusCode).toBe(200);
    expect(next.json().remaining.count).toBe(0);
    const repeat = await app.inject({
      method: 'POST',
      url: retention,
      headers: admin,
      payload: { confirmation: 'COMPACT' },
    });
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json()).toMatchObject({ backup: null, compacted: 0 });
  } finally {
    if (app) await app.close();
    else if (db.isOpen) db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
