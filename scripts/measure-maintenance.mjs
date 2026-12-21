import process from 'node:process';
import console from 'node:console';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  createMarketFixture,
  openCompletedMarketSeason,
} from '../src/server/baseball/offseason/fixtures/market.ts';
import { applyOffseasonWrite } from '../src/server/baseball/offseason/market/repository.ts';
import {
  compactMarketHistory,
  marketRetentionCandidates,
  marketRetentionPlan,
} from '../src/server/baseball/offseason/market/retention.ts';
import { inTransaction } from '../src/server/infrastructure/storage/database.ts';
import { backUpDatabase } from '../src/server/infrastructure/storage/world/world-backup.ts';
import { snapshotRetentionPlan } from '../src/server/baseball/offseason/snapshots/retention.ts';

const directory = mkdtempSync(join(tmpdir(), 'baseball-maintenance-measure-'));
let db;
function measure(work) {
  const start = performance.now();
  const value = work();
  return { value, ms: Number((performance.now() - start).toFixed(2)) };
}
function counts() {
  return Object.fromEntries(
    [
      'offseason_tick_clubs',
      'offseason_player_snapshots',
      'offseason_proposals',
      'offseason_offers',
      'offseason_transactions',
      'contract_operations',
    ].map((table) => [table, db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n]),
  );
}
try {
  const setup = measure(() => {
    db = createMarketFixture(directory, 71);
    openCompletedMarketSeason(db);
    for (let step = 0; step < 1000; step++) {
      inTransaction(db, () => applyOffseasonWrite(db, { kind: 'step', now: 30000 }));
      if (db.prepare('SELECT state FROM offseason_ticks WHERE id=1').get()?.state === 'done')
        return;
    }
    throw new Error('The fixture did not finish its first tick.');
  });
  const before = counts();
  const preview = measure(() => marketRetentionCandidates(db));
  const plans = { clubs: marketRetentionPlan(db), snapshots: snapshotRetentionPlan(db) };
  const backupStart = performance.now();
  const backup = await backUpDatabase(db, directory);
  const backupMs = Number((performance.now() - backupStart).toFixed(2));
  // BEGIN IMMEDIATE through COMMIT includes lock acquisition and commit.
  const batch = measure(() => inTransaction(db, () => compactMarketHistory(db)));
  const after = counts();
  const remaining = marketRetentionCandidates(db);
  console.log(
    JSON.stringify(
      {
        node: process.version,
        sqlite: db.prepare('SELECT sqlite_version() AS version').get().version,
        setupMs: setup.ms,
        before,
        preview,
        backupMs,
        backupBytes: statSync(backup).size,
        batch,
        after,
        remaining,
        plans,
        note: 'Disposable fixture. Bytes are logical payload savings. Batch time includes lock acquisition and commit.',
      },
      null,
      2,
    ),
  );
} finally {
  db?.close();
  rmSync(directory, { recursive: true, force: true });
}
