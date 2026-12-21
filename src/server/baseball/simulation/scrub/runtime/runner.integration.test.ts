import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { generateRoster } from '#server/world/seeding/players/roster';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';
import { pitchDelay } from '#server/baseball/simulation/games/pacing';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { createHostPlayback } from '#server/baseball/league/running/host-playback';
import { startScrubRunner } from './runner.ts';
import { latestSlot } from './slots.ts';
import { readScrubGame, readScrubSettings } from './repository.ts';

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-scrub-'));
  const db = openLeagueDatabase(directory);
  const roster = generateRoster({ teamId: 'unsigned', seed: 19, style: 'balanced' });
  [...roster.lineup, ...roster.bench, ...roster.rotation, ...roster.bullpen].forEach((player) => {
    const role = 'repertoire' in player ? 'pitcher' : 'batter';
    db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
      player.id,
      role,
      JSON.stringify(player),
    );
    initializeReadiness(db, player.id);
  });
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  return {
    db,
    writer,
    directory,
    async close() {
      await writer.close();
      db.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
async function until(check: () => boolean) {
  const deadline = Date.now() + 8000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Scrub did not reach its expected checkpoint.');
    await sleep(5);
  }
}
function regularState(db: ReturnType<typeof openLeagueDatabase>) {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('scrub_settings','scrub_current_game','player_readiness') ORDER BY name",
    )
    .all();
  return tables.map(({ name }) => [name, db.prepare(`SELECT * FROM ${name}`).all()]);
}
it('starts without spectators, recovers its exact cursor after restart and writes only participation readiness', async () => {
  const world = fixture();
  const errors: unknown[] = [];
  let runner: ReturnType<typeof startScrubRunner> | undefined;
  try {
    const before = regularState(world.db);
    const now = Date.parse('2026-12-08T18:00Z');
    await world.writer.write([
      { scrub: { kind: 'initialize', now: now - 86_400_000, timeZone: 'UTC' } },
    ]);
    runner = startScrubRunner(world.db, world.writer, { now: () => now, pitchMs: () => 0 }, (e) =>
      errors.push(e),
    );
    await until(() => (readScrubGame(world.db)?.cursor ?? 0) >= 32);
    await runner.close();
    runner = undefined;
    const saved = readScrubGame(world.db)!;
    expect(saved.snapshot.status).toBe('playing');
    const expected = createPlayback(saved.frozen);
    while (expected.snapshot().status === 'playing') expected.advance();
    runner = startScrubRunner(world.db, world.writer, { now: () => now, pitchMs: () => 0 }, (e) =>
      errors.push(e),
    );
    await until(() => readScrubGame(world.db)?.snapshot.status === 'final');
    await runner.close();
    runner = undefined;
    expect(readScrubGame(world.db)?.snapshot).toEqual(expected.snapshot());
    expect(readScrubGame(world.db)?.applied).toBe(true);
    const readiness = world.db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all();
    expect(readiness.some(({ revision }) => Number(revision) > 0)).toBe(true);
    await world.writer.write([{ scrub: { kind: 'finalize', id: saved.id } }]);
    expect(world.db.prepare('SELECT * FROM player_readiness ORDER BY player_id').all()).toEqual(
      readiness,
    );
    expect(regularState(world.db)).toEqual(before);
    expect(errors).toEqual([]);
  } finally {
    await runner?.close();
    await world.close();
  }
});
it('rolls back failed worker requests and retries the same slot and final exactly once', async () => {
  const world = fixture();
  try {
    const now = Date.parse('2026-12-08T18:00Z');
    await world.writer.write([
      { scrub: { kind: 'initialize', now: now - 86_400_000, timeZone: 'UTC' } },
    ]);
    await expect(
      world.writer.write([
        { scrub: { kind: 'claim', now } },
        { sql: 'INSERT INTO missing VALUES(1)', values: [] },
      ]),
    ).rejects.toThrow('missing');
    expect(readScrubSettings(world.db).lastDate).toBeUndefined();
    expect(readScrubGame(world.db)).toBeUndefined();
    await world.writer.write([{ scrub: { kind: 'claim', now } }]);
    const game = readScrubGame(world.db)!;
    const playback = createPlayback(game.frozen);
    let cursor = 0;
    while (playback.snapshot().status === 'playing') {
      playback.advance();
      cursor++;
    }
    const final = {
      scrub: {
        kind: 'checkpoint' as const,
        id: game.id,
        previous: 0,
        cursor,
        snapshot: playback.snapshot(),
      },
    };
    const before = world.db.prepare('SELECT * FROM player_readiness').all();
    await expect(
      world.writer.write([final, { sql: 'INSERT INTO missing VALUES(1)', values: [] }]),
    ).rejects.toThrow('missing');
    expect(readScrubGame(world.db)).toEqual(game);
    expect(world.db.prepare('SELECT * FROM player_readiness').all()).toEqual(before);
    await world.writer.write([final]);
    const after = world.db.prepare('SELECT * FROM player_readiness').all();
    await world.writer.write([final]);
    expect(world.db.prepare('SELECT * FROM player_readiness').all()).toEqual(after);
  } finally {
    await world.close();
  }
});
it('pauses active playback with its world and catches up only the latest slot on resume', async () => {
  const world = fixture();
  let now = Date.parse('2026-12-08T19:00Z');
  const errors: unknown[] = [];
  // Host lifecycle owns its own shared writer, as in a real world runtime.
  const host = createHostPlayback(
    world.db,
    world.directory,
    { pitchMs: 0, slatePauseMs: 0, now: () => now },
    0,
    (e) => errors.push(e),
    true,
  );
  try {
    await host.scrubReady;
    await host.writeScrub({
      kind: 'settings',
      now: now - 86_400_000,
      revision: 0,
      enabled: true,
      time: '18:00',
    });
    // Same-value settings keep the initialization cutoff, so move it back for this clock fixture.
    world.db.prepare('UPDATE scrub_settings SET effective_from=?').run(now - 86_400_000);
    expect(readScrubGame(world.db)).toBeUndefined();
    await host.resumeWorld(now);
    await until(() => (readScrubGame(world.db)?.cursor ?? 0) > 0);
    await host.pauseWorld();
    const saved = readScrubGame(world.db)!;
    await sleep(20);
    expect(readScrubGame(world.db)).toEqual(saved);
    now += 3 * 86_400_000;
    await host.resumeWorld(now - 3 * 86_400_000);
    await until(() => readScrubGame(world.db)?.id !== saved.id);
    expect(readScrubSettings(world.db).lastDate).toBe(
      latestSlot({ ...readScrubSettings(world.db), lastDate: undefined }, now)?.date,
    );
    expect(errors).toEqual([]);
  } finally {
    await host.close();
    await world.close();
  }
});

it('recovers from a failed final acknowledgement using its last committed cursor', async () => {
  const world = fixture();
  let failed = false;
  const errors: unknown[] = [];
  const writer: Pick<ReturnType<typeof createWriteQueue>, 'write'> = {
    write: async (operations) => {
      if (
        !failed &&
        operations.some(
          (op) =>
            'scrub' in op && op.scrub.kind === 'checkpoint' && op.scrub.snapshot.status === 'final',
        )
      ) {
        failed = true;
        throw new Error('Final write failed');
      }
      await world.writer.write(operations);
    },
  };
  const now = Date.parse('2026-12-08T18:00Z');
  await world.writer.write([
    { scrub: { kind: 'initialize', now: now - 86_400_000, timeZone: 'UTC' } },
  ]);
  const runner = startScrubRunner(world.db, writer, { now: () => now, pitchMs: () => 0 }, (error) =>
    errors.push(error),
  );
  try {
    await until(() => failed);
    expect(readScrubGame(world.db)?.snapshot.status).toBe('playing');
    expect(readScrubGame(world.db)?.applied).toBe(false);
    await until(() => readScrubGame(world.db)?.applied === true);
    expect(readScrubGame(world.db)?.snapshot.status).toBe('final');
    expect(errors).toHaveLength(1);
  } finally {
    await runner.close();
    await world.close();
  }
});

it('prepares one hour before play without watchers and preserves the announced lineup through runner recovery', async () => {
  const world = fixture();
  const start = Date.parse('2026-12-08T18:00Z');
  let now = start - 3_600_001,
    cycles = 0;
  const errors: unknown[] = [];
  let runner: ReturnType<typeof startScrubRunner> | undefined;
  const pacing = {
    now: () => now,
    pitchMs: () => 0,
    wait: async (_ms: number, signal: AbortSignal) => {
      cycles++;
      await sleep(5, undefined, { signal });
    },
  };
  try {
    await world.writer.write([
      { scrub: { kind: 'initialize', now: start - 86_400_000, timeZone: 'UTC' } },
    ]);
    runner = startScrubRunner(world.db, world.writer, pacing, (e) => errors.push(e));
    await until(() => cycles > 0);
    expect(world.db.prepare('SELECT count(*) AS n FROM scrub_lineup_plan').get()?.n).toBe(0);
    now = start - 3_600_000;
    await until(
      () => Number(world.db.prepare('SELECT count(*) AS n FROM scrub_lineup_plan').get()?.n) === 1,
    );
    expect(readScrubGame(world.db)).toBeUndefined();
    expect(readScrubSettings(world.db).lastDate).toBeUndefined();
    await runner.close();
    runner = undefined;
    const saved = world.db.prepare('SELECT * FROM scrub_lineup_plan').get()!;
    using reopened = openLeagueDatabase(world.directory);
    expect(reopened.prepare('SELECT * FROM scrub_lineup_plan').get()).toEqual(saved);
    runner = startScrubRunner(world.db, world.writer, pacing, (e) => errors.push(e));
    now = start;
    await until(() => (readScrubGame(world.db)?.cursor ?? 0) > 0);
    await runner.close();
    runner = undefined;
    const plan = JSON.parse(String(saved.assignments));
    const game = readScrubGame(world.db)!;
    for (const side of ['away', 'home'] as const)
      expect(
        game.frozen.fixture[side].lineup.map(({ id, position }) => ({ id, position })),
      ).toEqual(plan[side]);
    expect(errors).toEqual([]);
  } finally {
    await runner?.close();
    await world.close();
  }
});

it('applies saved Scrub pace changes and restores the world baseline during the same game', async () => {
  const world = fixture();
  const now = Date.parse('2026-12-09T20:00Z');
  const delays: number[] = [];
  const errors: unknown[] = [];
  let advance: (() => void) | undefined;
  const host = createHostPlayback(
    world.db,
    world.directory,
    {
      pitchMs: 1000,
      slatePauseMs: 1000,
      now: () => now,
      wait: async (ms, signal) => {
        if (ms < 1000 || ms === 60_000 || !readScrubGame(world.db)?.cursor)
          return sleep(1, undefined, { signal });
        delays.push(ms);
        await new Promise<void>((resolve) => {
          const done = () => {
            signal.removeEventListener('abort', done);
            resolve();
          };
          advance = done;
          signal.addEventListener('abort', done, { once: true });
          if (signal.aborted) done();
        });
      },
    },
    2000,
    (error) => errors.push(error),
    true,
  );
  try {
    await host.scrubReady;
    await host.writeScrub({
      kind: 'settings',
      now,
      revision: 0,
      enabled: true,
      time: '18:00',
      pitchMs: 7000,
    });
    world.db
      .prepare("UPDATE scrub_settings SET effective_from=?,time_zone='UTC'")
      .run(now - 86_400_000);
    await host.resumeWorld(now);
    await until(() => delays.length === 1);
    const game = readScrubGame(world.db)!;
    expect(delays[0]).toBe(pitchDelay(7000, game.snapshot));
    await host.writeScrub({
      kind: 'settings',
      now,
      revision: 1,
      enabled: true,
      time: '18:00',
      pitchMs: 9000,
    });
    advance!();
    await until(() => delays.length === 2);
    expect(delays[1]).toBe(pitchDelay(9000, readScrubGame(world.db)!.snapshot));
    await host.writeScrub({
      kind: 'settings',
      now,
      revision: 2,
      enabled: true,
      time: '18:00',
      pitchMs: null,
    });
    advance!();
    await until(() => delays.length === 3);
    expect(delays[2]).toBe(pitchDelay(2000, readScrubGame(world.db)!.snapshot));
    expect(readScrubGame(world.db)?.id).toBe(game.id);
    expect(readScrubGame(world.db)?.frozen).toEqual(game.frozen);
    expect(errors).toEqual([]);
  } finally {
    await host.close();
    await world.close();
  }
});
