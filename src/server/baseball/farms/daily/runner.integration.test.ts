import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { setImmediate as yieldLoop } from 'node:timers/promises';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { initializeLeague } from '#server/baseball/league/repository';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import {
  ensureDefaultFarm,
  provisionPendingDefaultFarms,
} from '#server/baseball/farms/provisioning/default-farms';
import { createLeaguePlayback } from '#server/baseball/league/running/league-playback';
import { resultWrite } from '#server/baseball/league/history/game-checkpoints';
import type { GameEvent } from '#models/game-result';
import { applyFarmDailyWrite } from './repository.ts';
import { startFarmDailyRunner } from './runner.ts';

it('logs one start and stop for all games in a farm day', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-farm-batch-'));
  const db = openLeagueDatabase(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  const errors: unknown[] = [];
  const logs: Record<string, unknown>[] = [];
  const now = Date.parse('2026-06-01T20:00:00Z');
  let runner: ReturnType<typeof startFarmDailyRunner> | undefined;
  try {
    prepareFarmDay(db, 49, now);
    const games = Number(
      db
        .prepare(
          "SELECT count(DISTINCT game_id) AS n FROM farm_day_teams WHERE local_date='2026-06-01' AND bye=0",
        )
        .get()?.n,
    );
    expect(games).toBeGreaterThan(1);
    runner = startFarmDailyRunner(
      db,
      writer,
      { now: () => now, wait: (ms, signal) => waitForFarmRunner(ms, signal) },
      'UTC',
      (error) => errors.push(error),
      (fields) => logs.push(fields),
    );
    await vi.waitFor(() => expect(logs).toHaveLength(2), { timeout: 30_000 });
    expect(logs).toEqual([
      { job: 'farm-games', event: 'started', date: '2026-06-01' },
      { job: 'farm-games', event: 'stopped', date: '2026-06-01', games, reason: 'completed' },
    ]);
    expect(errors).toEqual([]);
  } finally {
    await runner?.close();
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('runs and commits a farm final through the shared playback and writer path', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-farm-runner-'));
  const db = openLeagueDatabase(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  const errors: unknown[] = [];
  const now = Date.parse('2026-06-01T20:00:00Z');
  let runner: ReturnType<typeof startFarmDailyRunner> | undefined;
  try {
    prepareFarmDay(db, 46, now);
    const start = () =>
      startFarmDailyRunner(
        db,
        writer,
        {
          now: () => now,
          wait: (ms, signal) => waitForFarmRunner(ms, signal),
        },
        'UTC',
        (error) => errors.push(error),
      );
    const gameId = String(
      db
        .prepare(
          "SELECT game_id FROM farm_day_teams WHERE bye=0 AND local_date='2026-06-01' ORDER BY game_id LIMIT 1",
        )
        .get()?.game_id,
    );
    runner = start();
    await vi.waitFor(
      () =>
        expect(
          db.prepare('SELECT cursor FROM league_game_runs WHERE game_id=?').get(gameId)?.cursor,
        ).toBeGreaterThan(0),
      { timeout: 10_000 },
    );
    const normalInputs = {
      fixture: exhibitionFixture,
      pitchers: exhibitionPitching,
      engine: currentSeasonEngine.engine,
      tuning: leagueTuningProfiles[currentSeasonEngine.tuningProfile],
    };
    const normal = createLeaguePlayback(normalInputs);
    const control = createLeaguePlayback(normalInputs);
    for (let index = 0; index < 64; index++) {
      expect(normal.advance()).toEqual(control.advance());
      if (index % 8 === 0) await yieldLoop();
    }
    expect(normal.snapshot()).toEqual(control.snapshot());
    // Ordinary writes must still be acknowledged while the farm worker is active.
    await writer.write([{ sql: 'UPDATE world_settings SET revision=revision+1', values: [] }]);
    await runner.close();
    runner = undefined;
    const savedCursor = db
      .prepare('SELECT cursor FROM league_game_runs WHERE game_id=?')
      .get(gameId)?.cursor;
    expect(savedCursor).toBeGreaterThan(0);
    expect(
      db.prepare('SELECT status,cursor FROM league_game_runs WHERE game_id=?').get(gameId),
    ).toEqual({
      status: 'live',
      cursor: savedCursor,
    });
    runner = start();
    await vi.waitFor(
      () =>
        expect(
          db.prepare('SELECT 1 FROM farm_final_receipts WHERE game_id=?').get(gameId),
        ).toBeTruthy(),
      { timeout: 10_000 },
    );
    await runner.close();
    runner = undefined;
    runner = start();
    await vi.waitFor(
      () =>
        expect(
          db.prepare('SELECT status FROM farm_days WHERE local_date=?').get('2026-06-01'),
        ).toEqual({ status: 'final' }),
      { timeout: 10_000 },
    );
    await runner.close();
    runner = undefined;
    expect(
      db.prepare('SELECT status,cursor FROM league_game_runs WHERE game_id=?').get(gameId),
    ).toMatchObject({
      status: 'final',
      cursor: expect.any(Number),
    });
    expect(
      db.prepare('SELECT 1 FROM league_game_results WHERE game_id=?').get(gameId),
    ).toBeTruthy();
    expect(
      db.prepare('SELECT 1 FROM notable_game_tracking WHERE game_id=?').get(gameId),
    ).toBeTruthy();
    expect(errors).toEqual([]);
  } finally {
    await runner?.close();
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('rejects a completed farm replay that differs from its stored final checkpoint', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-farm-recovery-'));
  const db = openLeagueDatabase(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  const errors: unknown[] = [];
  const now = Date.parse('2026-06-01T20:00:00Z');
  let runner: ReturnType<typeof startFarmDailyRunner> | undefined;
  try {
    prepareFarmDay(db, 47, now);
    const gameId = String(
      db
        .prepare(
          "SELECT game_id FROM farm_day_teams WHERE bye=0 AND local_date='2026-06-01' ORDER BY game_id LIMIT 1",
        )
        .get()?.game_id,
    );
    const inputs = JSON.parse(
      String(db.prepare('SELECT inputs FROM league_game_runs WHERE game_id=?').get(gameId)?.inputs),
    );
    const playback = createLeaguePlayback(inputs);
    const events: GameEvent[] = [];
    let cursor = 0;
    while (playback.snapshot().status === 'playing') {
      const event = playback.advance();
      if (event) events.push(event);
      cursor++;
    }
    const final = playback.snapshot();
    if (final.status !== 'final') throw new Error('Expected a final farm fixture.');
    const inconsistent = {
      ...final,
      result: {
        ...final.result,
        home: { ...final.result.home, runs: final.result.home.runs + 1 },
      },
    };
    inTransaction(db, () => {
      const insert = db.prepare(
        'INSERT INTO league_game_events(game_id,sequence,event) VALUES(?,?,?)',
      );
      events.forEach((event) => insert.run(gameId, event.sequence, JSON.stringify(event)));
      const result = resultWrite(gameId, final.result, now, playback.pitchingDecisions(), final);
      db.prepare(result.sql).run(...result.values);
      db.prepare(
        "UPDATE league_game_runs SET status='final',cursor=?,snapshot=? WHERE game_id=?",
      ).run(cursor, JSON.stringify(inconsistent), gameId);
    });
    runner = startFarmDailyRunner(
      db,
      writer,
      { now: () => now, wait: (ms, signal) => waitForFarmRunner(ms, signal) },
      'UTC',
      (error) => errors.push(error),
    );
    await vi.waitFor(() => expect(errors.length).toBeGreaterThan(0), { timeout: 10_000 });
    expect(String(errors[0])).toContain('final replay did not match its saved checkpoint');
    expect(
      db.prepare('SELECT 1 FROM farm_final_receipts WHERE game_id=?').get(gameId),
    ).toBeUndefined();
  } finally {
    await runner?.close();
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('acknowledges concurrent claims once through the shared writer', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-farm-claims-'));
  const db = openLeagueDatabase(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  const now = Date.parse('2026-06-01T20:00:00Z');
  try {
    initializeLeague(db, { seed: 48, preset: 'short' });
    inTransaction(db, () =>
      applyFarmDailyWrite(db, {
        kind: 'initialize',
        now: Date.parse('2026-06-01T00:00:00Z'),
        timeZone: 'UTC',
      }),
    );
    const claim = { farmDaily: { kind: 'claim' as const, now } };
    await Promise.all([writer.write([claim]), writer.write([claim])]);
    expect(db.prepare('SELECT count(*) AS count FROM farm_days').get()?.count).toBe(1);
    expect(db.prepare('SELECT local_date FROM farm_days').get()).toEqual({
      local_date: '2026-06-01',
    });
  } finally {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

function prepareFarmDay(db: ReturnType<typeof openLeagueDatabase>, seed: number, now: number) {
  initializeLeague(db, { seed, preset: 'short' });
  inTransaction(db, () => {
    ensureDefaultFarm(db, 'north-1', now);
    ensureDefaultFarm(db, 'north-2', now);
    let pending = 1;
    while (pending > 0)
      pending = provisionPendingDefaultFarms(db, { farmLimit: 1, playerBatchSize: 25, now });
    applyFarmDailyWrite(db, {
      kind: 'initialize',
      now: Date.parse('2026-06-01T00:00:00Z'),
      timeZone: 'UTC',
    });
    applyFarmDailyWrite(db, { kind: 'claim', now });
    while (
      db.prepare("SELECT status FROM farm_days WHERE local_date='2026-06-01'").get()?.status ===
      'preparing'
    )
      applyFarmDailyWrite(db, { kind: 'prepare', now });
  });
}

function waitForFarmRunner(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => {
        signal.removeEventListener('abort', stop);
        resolve();
      },
      Math.min(ms, 250),
    );
    function stop() {
      clearTimeout(timer);
      reject(new Error('Farm runner stopped.'));
    }
    signal.addEventListener('abort', stop, { once: true });
  });
}
