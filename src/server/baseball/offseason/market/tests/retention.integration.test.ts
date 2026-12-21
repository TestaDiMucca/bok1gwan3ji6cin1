import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createMarketTraceStore } from '#server/baseball/offseason/market/diagnostics';
import { readSimulatorRun } from '#server/baseball/offseason/simulator/read';
import { marketRetentionCandidates } from '../retention.ts';
import { fixture, complete, step, round } from './market-fixture.ts';

it('compacts only completed ticks and preserves subsequent rounds across restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'market-retention-'));
  const other = mkdtempSync(join(tmpdir(), 'market-retention-control-'));
  let db = fixture(directory);
  let writer = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    db.exec('UPDATE player_contracts SET seasons=1');
    complete(db);
    step(db, 30000);
    expect(marketRetentionCandidates(db).count).toBe(0);
    await writer.write([{ compactMarketHistory: true }]);
    round(db, 30000);
    const before = marketRetentionCandidates(db);
    expect(before.count).toBeGreaterThan(0);
    expect(before.bytes).toBeGreaterThan(0);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    copyFileSync(join(directory, 'world.sqlite'), join(other, 'world.sqlite'));
    using control = openLeagueDatabase(other);
    const clubs = db
      .prepare('SELECT tick_id,team_id,candidates,cursor FROM offseason_tick_clubs ORDER BY 1,2')
      .all();
    await expect(
      writer.write([
        { compactMarketHistory: true },
        { sql: 'INSERT INTO missing_table VALUES(1)', values: [] },
      ]),
    ).rejects.toThrow('missing_table');
    expect(marketRetentionCandidates(db)).toEqual(before);
    createMarketTraceStore(db, 'retention-test');
    const metadata = {
      id: 'retention-test',
      seed: 1,
      poolSize: 1,
      scenario: 'neutral' as const,
      mode: 'run' as const,
      traceEnabled: true,
      config: { seed: 1, poolSize: 1, scenario: 'neutral' as const },
      sourceSeasonIds: ['continental-1'],
      requestedStatus: 'ready' as const,
      transientBlockedReason: null,
    };
    const report = readSimulatorRun(db, metadata);
    while (marketRetentionCandidates(db).count)
      await writer.write([{ compactMarketHistory: true }]);
    expect(
      db
        .prepare('SELECT tick_id,team_id,candidates,cursor FROM offseason_tick_clubs ORDER BY 1,2')
        .all(),
    ).toEqual(clubs);
    expect(readSimulatorRun(db, metadata)).toEqual(report);
    expect(await writer.writeResult([{ compactMarketHistory: true }])).toBe(0);
    await writer.close();
    db.close();
    db = openLeagueDatabase(directory);
    writer = createWriteQueue(join(directory, 'world.sqlite'));
    round(db, 60000);
    round(control, 60000);
    for (const table of [
      'offseason_proposals',
      'offseason_offers',
      'offseason_transactions',
      'contract_operations',
    ])
      expect(db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()).toEqual(
        control.prepare(`SELECT * FROM ${table} ORDER BY 1`).all(),
      );
  } finally {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});
