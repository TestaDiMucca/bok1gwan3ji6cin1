import { mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { fixture, complete, step, round } from './market-fixture.ts';
import { openLeagueDatabase, inTransaction } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { readOffseason } from '#server/baseball/offseason/windows/repository';
import { startRosterProcessingRunner } from '#server/baseball/offseason/windows/runner';
import { applyOffseasonWrite } from '../repository.ts';
import { associatePlayer } from '#server/baseball/players/memberships';
import { marketPolicy } from '#data/offseason/market-policy';
import { resetCurrentSeasons } from '#server/application/management/world/world-maintenance';
import { applyClosureWrite } from '#server/application/management/closures';
import { managedLeague } from '#server/application/management/leagues/drafts';

it('resumes a collected tick after restart with the same offers, outcomes and unique receipts', () => {
  const first = mkdtempSync(join(tmpdir(), 'market-before-')),
    second = mkdtempSync(join(tmpdir(), 'market-after-'));
  try {
    using db = fixture(first);
    db.exec('UPDATE player_contracts SET seasons=1');
    complete(db);
    step(db, 30000);
    step(db, 30000);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    copyFileSync(join(first, 'world.sqlite'), join(second, 'world.sqlite'));
    using recovered = openLeagueDatabase(second);
    round(db, 30000);
    round(recovered, 30000);
    for (const table of [
      'offseason_proposals',
      'offseason_offers',
      'offseason_transactions',
      'contract_operations',
    ])
      expect(recovered.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()).toEqual(
        db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all(),
      );
    expect(readOffseason(recovered, 'continental-1')).toEqual(readOffseason(db, 'continental-1'));
    round(recovered, 30000);
    expect(readOffseason(recovered, 'continental-1')?.round).toBe(1);
  } finally {
    rmSync(first, { recursive: true, force: true });
    rmSync(second, { recursive: true, force: true });
  }
});

it('rolls back a queued partial step, retries it, and keeps automatic headless rounds bounded', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'market-writer-'));
  let queue: ReturnType<typeof createWriteQueue> | undefined,
    runner: ReturnType<typeof startRosterProcessingRunner> | undefined;
  try {
    using db = fixture(directory);
    complete(db);
    queue = createWriteQueue(join(directory, 'world.sqlite'));
    await expect(
      queue.write([
        { offseason: { kind: 'step', now: 30000 } },
        { sql: 'INSERT INTO missing_table VALUES(1)', values: [] },
      ]),
    ).rejects.toThrow('missing_table');
    expect(
      db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick,
    ).toBeNull();
    expect(db.prepare('SELECT count(*) AS n FROM offseason_ticks').get()!.n).toBe(0);
    let now = 30000;
    const errors: unknown[] = [];
    runner = startRosterProcessingRunner(
      db,
      queue,
      () => now,
      (error) => errors.push(error),
    );
    await expect.poll(() => readOffseason(db, 'continental-1')?.round, { timeout: 5000 }).toBe(1);
    await expect
      .poll(
        () => db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick,
        { timeout: 5000 },
      )
      .toBeNull();
    expect(errors).toEqual([]);
    await runner.close();
    runner = undefined;
    now = 9000000;
    runner = startRosterProcessingRunner(
      db,
      queue,
      () => now,
      (error) => errors.push(error),
    );
    await expect.poll(() => readOffseason(db, 'continental-1')?.round, { timeout: 5000 }).toBe(2);
    await expect
      .poll(
        () => db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick,
        { timeout: 5000 },
      )
      .toBeNull();
    expect(db.prepare('SELECT next_due FROM offseason_clock WHERE id=1').get()!.next_due).toBe(
      9030000,
    );
    expect(errors).toEqual([]);
  } finally {
    await runner?.close();
    await queue?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('allows a paused partial round to be reconsidered without reusing a different operation payload', () => {
  using db = fixture();
  db.exec('UPDATE player_contracts SET seasons=1');
  complete(db);
  step(db, 30000);
  for (let i = 0; i < 1000; i++) {
    const state = db.prepare('SELECT state FROM offseason_ticks WHERE id=1').get()!.state;
    if (state === 'settling') break;
    step(db, 30000);
  }
  step(db, 30000);
  inTransaction(db, () =>
    applyOffseasonWrite(db, {
      kind: 'control',
      seasonId: 'continental-1',
      revision: 0,
      action: 'pause',
      now: 30000,
    }),
  );
  round(db, 30000);
  expect(readOffseason(db, 'continental-1')?.round).toBe(0);
  const revision = readOffseason(db, 'continental-1')!.revision;
  inTransaction(db, () =>
    applyOffseasonWrite(db, {
      kind: 'control',
      seasonId: 'continental-1',
      revision,
      action: 'resume',
      now: 30001,
    }),
  );
  round(db, 60000);
  expect(readOffseason(db, 'continental-1')?.round).toBe(1);
  expect(
    db
      .prepare(
        "SELECT player_id,count(*) AS n FROM player_contracts WHERE status='active' GROUP BY player_id HAVING n>1",
      )
      .all(),
  ).toEqual([]);
});

it('bounds candidate evaluation and blocks an unavailable saved policy without changing its decisions', () => {
  using db = fixture();
  db.exec('DELETE FROM club_farm_links');
  const source = db
    .prepare(
      "SELECT player_id FROM player_memberships WHERE team_id='north-1' AND role='batter' AND slot>9 AND ended_at IS NULL LIMIT 1",
    )
    .get()!;
  const profile = String(
    db.prepare('SELECT player FROM players WHERE id=?').get(source.player_id)!.player,
  );
  associatePlayer(db, String(source.player_id), null);
  for (let i = 0; i < 120; i++)
    db.prepare("INSERT INTO players(id,role,player) VALUES(?,'batter',?)").run(
      `pool-${i}`,
      profile,
    );
  complete(db);
  db.exec("UPDATE offseason_windows SET phase='market'");
  step(db, 30000);
  const club = db.prepare("SELECT * FROM offseason_tick_clubs WHERE team_id='north-1'").get()!;
  expect(JSON.parse(String(club.candidates)).length).toBe(marketPolicy.candidateLimit);
  step(db, 30000);
  expect(
    db.prepare("SELECT cursor FROM offseason_tick_clubs WHERE team_id='north-1'").get()!.cursor,
  ).toBe(marketPolicy.evaluationBatchSize);
  expect(db.prepare('SELECT count(*) AS n FROM offseason_proposals').get()!.n).toBe(0);
  const plan = db
    .prepare(
      "EXPLAIN QUERY PLAN SELECT player_id FROM offseason_tick_players WHERE tick_id=1 AND source_team_id IS NULL AND role='batter'",
    )
    .all();
  expect(JSON.stringify(plan)).toContain('offseason_pool_by_tick');
  db.exec("UPDATE offseason_ticks SET policy_version='unavailable-policy'");
  round(db, 30000);
  expect(readOffseason(db, 'continental-1')).toMatchObject({ paused: true, round: 0 });
  expect(readOffseason(db, 'continental-1')?.blockedReason).toContain('saved market policy');
  expect(db.prepare('SELECT count(*) AS n FROM offseason_proposals').get()!.n).toBe(0);
});

it('clears pending reservations and captured rounds when a season is reset', () => {
  using db = fixture();
  db.exec('UPDATE player_contracts SET seasons=1');
  complete(db);
  step(db, 30000);
  for (let i = 0; i < 60; i++) {
    if (db.prepare("SELECT 1 FROM offseason_offers WHERE status='live' LIMIT 1").get()) break;
    step(db, 30000);
  }
  expect(
    db.prepare("SELECT 1 FROM offseason_offers WHERE status='live' LIMIT 1").get(),
  ).toBeDefined();
  resetCurrentSeasons(db, 100000);
  expect(readOffseason(db, 'continental-1')).toBeNull();
  expect(
    db.prepare("SELECT count(*) AS n FROM offseason_offers WHERE status='live'").get()!.n,
  ).toBe(0);
  expect(db.prepare('SELECT count(*) AS n FROM offseason_ticks').get()!.n).toBe(0);
  expect(
    db.prepare('SELECT active_tick FROM offseason_clock WHERE id=1').get()!.active_tick,
  ).toBeNull();
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('closes a league window while retaining released contract records', () => {
  using db = fixture();
  complete(db);
  step(db, 30000);
  db.exec(
    "DELETE FROM club_farm_links WHERE parent_team_id IN (SELECT team_id FROM season_clubs WHERE season_id='continental-1') OR farm_team_id IN (SELECT team_id FROM season_clubs WHERE season_id='continental-1')",
  );
  inTransaction(db, () =>
    applyClosureWrite(db, {
      kind: 'schedule',
      target: 'league',
      id: 'continental',
      revision: managedLeague(db, 'continental').revision,
      now: 30000,
    }),
  );
  inTransaction(db, () => applyClosureWrite(db, { kind: 'process', now: 30000 }));
  round(db, 30000);
  expect(readOffseason(db, 'continental-1')).toMatchObject({ phase: 'published', paused: true });
  expect(
    db
      .prepare(
        `SELECT count(*) AS n FROM player_contracts c JOIN teams t ON t.id=c.team_id
        JOIN divisions d ON d.id=t.division_id JOIN leagues l ON l.id=d.league_id
        WHERE l.id='continental' AND c.status='active'`,
      )
      .get()!.n,
  ).toBe(0);
  expect(
    db
      .prepare(
        `SELECT count(*) AS n FROM player_contracts c JOIN teams t ON t.id=c.team_id
    JOIN divisions d ON d.id=t.division_id WHERE d.league_id='continental' AND c.status='released'`,
      )
      .get()?.n,
  ).toBeGreaterThan(0);
  expect(db.prepare('SELECT count(*) AS n FROM contract_closures').get()!.n).toBe(10);
  expect(db.prepare('SELECT count(*) AS n FROM seasons').get()!.n).toBe(1);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
