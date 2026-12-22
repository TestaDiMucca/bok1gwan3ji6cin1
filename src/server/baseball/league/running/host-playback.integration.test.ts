import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { createHostPlayback } from './host-playback.ts';

it('resumes unrelated leagues during maintenance without starting a pending re-roll', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-reroll-resume-leagues-'));
  const db = openLeagueDatabase(directory);
  let host: ReturnType<typeof createHostPlayback> | undefined;
  try {
    initializeLeague(db, { seed: 81, preset: 'short' });
    initializeLeague(db, { seed: 82, preset: 'short', league: 'coastal' });
    db.exec(`INSERT INTO league_rerolls(id,league_ids,targets,seed,state,created_at,replay_clock)
      VALUES('pending','["continental"]','[]',1,'replaying',0,0)`);
    const errors: unknown[] = [];
    host = createHostPlayback(
      db,
      directory,
      {
        pitchMs: 2000,
        slatePauseMs: 30000,
        now: () => 0,
        wait: (ms, signal) => sleep(Math.min(ms, 5), undefined, { signal }),
      },
      1500,
      (error) => errors.push(error),
    );
    const count = (season: string) =>
      Number(
        db
          .prepare(
            `SELECT count(*) AS n FROM league_game_runs r
      JOIN scheduled_games g ON g.id=r.game_id WHERE g.season_id=?`,
          )
          .get(season)?.n,
      );
    await host.exclusive(async () => {
      host!.resumeLeaguesDuringMaintenance();
      await vi.waitFor(() => expect(count('coastal-1')).toBeGreaterThan(0), { timeout: 5000 });
      expect(count('continental-1')).toBe(0);
      db.exec("DELETE FROM league_rerolls WHERE id='pending'");
    });
    expect(errors).toEqual([]);
  } finally {
    await host?.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 15000);

it('resets and replays current-season progress after a checkpoint mismatch', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-checkpoint-recovery-'));
  let host: ReturnType<typeof createHostPlayback> | undefined;
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    let time = 0;
    const errors: unknown[] = [];
    host = createHostPlayback(
      db,
      directory,
      {
        pitchMs: 2000,
        slatePauseMs: 30000,
        now: () => time,
        wait: (ms: number, signal: AbortSignal) => sleep(Math.min(ms, 2), undefined, { signal }),
      },
      1500,
      (error) => errors.push(error),
    );
    const read = () =>
      db
        .prepare(
          'SELECT game_id AS id,snapshot,cursor,stage_until AS stageUntil FROM league_game_runs ORDER BY game_id LIMIT 1',
        )
        .get();
    await vi.waitFor(() => expect(read()?.stageUntil).toBe(10000), { timeout: 5000 });
    time = 10000;
    await vi.waitFor(() => expect(Number(read()?.cursor)).toBeGreaterThan(0), { timeout: 5000 });
    await host.pauseWorld();
    const saved = read()!;
    const snapshot = JSON.parse(String(saved.snapshot));
    snapshot.position.inning++;
    db.prepare('UPDATE league_game_runs SET snapshot=? WHERE game_id=?').run(
      JSON.stringify(snapshot),
      saved.id,
    );

    await host.resumeWorld(10000);
    await vi.waitFor(
      () =>
        expect(db.prepare('SELECT count(*) AS count FROM league_game_results').get()?.count).toBe(
          5,
        ),
      { timeout: 5000 },
    );
    await vi.waitFor(() =>
      expect(
        db.prepare('SELECT slate FROM league_clock WHERE season_id=?').get('continental-1')?.slate,
      ).toBe(2),
    );
    expect(errors).toEqual([]);
  } finally {
    await host?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('drains a warming game, stays paused through restart and preserves its remaining delay', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-paused-host-'));
  let host: ReturnType<typeof createHostPlayback> | undefined;
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    let time = 0;
    const pacing = {
      pitchMs: 2000,
      slatePauseMs: 30000,
      now: () => time,
      wait: (ms: number, signal: AbortSignal) => sleep(Math.min(ms, 2), undefined, { signal }),
    };
    const errors: unknown[] = [];
    const read = () =>
      db
        .prepare(
          'SELECT inputs,snapshot,cursor,stage_until,next_play_at FROM league_game_runs ORDER BY game_id LIMIT 1',
        )
        .get();
    host = createHostPlayback(db, directory, pacing, 1500, (error) => errors.push(error));
    await vi.waitFor(() => expect(read()?.stage_until).toBe(10000), { timeout: 5000 });
    time = 4000;
    const pausedAt = await host.pauseWorld();
    expect(pausedAt).toBe(4000);
    const frozen = read()!;
    expect(host.paused()).toBe(true);
    await expect(host.exclusive(() => undefined)).rejects.toThrow('Resume the world');
    await host.close();
    time = 100000;
    host = createHostPlayback(db, directory, pacing, 1500, (error) => errors.push(error), true);
    await sleep(10);
    expect(read()).toEqual(frozen);
    await host.resumeWorld(pausedAt);
    expect(host.paused()).toBe(false);
    expect(read()).toEqual({ ...frozen, stage_until: 106000, next_play_at: 106000 });
    time = 105999;
    await sleep(15);
    expect(read()!.cursor).toBe(0);
    time = 106000;
    await vi.waitFor(() => expect(read()!.stage_until).toBeNull());
    expect(read()!.inputs).toBe(frozen.inputs);
    await vi.waitFor(() => expect(Number(read()!.cursor)).toBeGreaterThan(0));
    const pitchPause = await host.pauseWorld();
    const pitching = read()!;
    expect(pitching.next_play_at).toBeGreaterThan(time);
    await host.close();
    time = 206000;
    host = createHostPlayback(db, directory, pacing, 1500, (error) => errors.push(error), true);
    await host.resumeWorld(pitchPause);
    const remaining = Number(pitching.next_play_at) - pitchPause;
    time += remaining - 1;
    await sleep(15);
    expect(read()!.cursor).toBe(pitching.cursor);
    time++;
    await vi.waitFor(() => expect(Number(read()!.cursor)).toBeGreaterThan(Number(pitching.cursor)));
    await host.pauseWorld();
    expect(errors).toEqual([]);
  } finally {
    await host?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each([
  { mode: 'constant' as const, randomValue: 0, gap: 60000 },
  { mode: 'constant' as const, randomValue: 1 - Number.EPSILON, gap: 300000 },
  { mode: 'monthly' as const, randomValue: 0, gap: 0 },
])(
  'staggers new $mode game starts within the configured range',
  async ({ mode, randomValue, gap }) => {
    const directory = mkdtempSync(join(tmpdir(), 'baseball-start-stagger-'));
    let host: ReturnType<typeof createHostPlayback> | undefined;
    const random = vi.spyOn(Math, 'random').mockReturnValue(randomValue);
    try {
      using db = openLeagueDatabase(directory);
      initializeLeague(db, { seed: 82, preset: 'short', mode });
      db.exec('UPDATE scheduled_games SET scheduled_at=NULL');
      let time = 0;
      const pacing = {
        pitchMs: 2000,
        slatePauseMs: 30000,
        now: () => time,
        wait: (ms: number, signal: AbortSignal) => sleep(Math.min(ms, 2), undefined, { signal }),
      };
      const readStarts = () =>
        db
          .prepare(
            `SELECT r.stage_until AS deadline FROM scheduled_games g
           JOIN league_game_runs r ON r.game_id=g.id
           WHERE g.slate=1 AND r.stage='warming' ORDER BY g.season_id,g.slot`,
          )
          .all() as { deadline: number }[];
      const errors: unknown[] = [];
      const startHost = () =>
        createHostPlayback(db, directory, pacing, 1500, (error) => errors.push(error));
      host = startHost();
      await vi.waitFor(() => expect(readStarts().length).toBeGreaterThan(1), { timeout: 5000 });

      const deadlines = readStarts().map(({ deadline }) => deadline);
      expect(deadlines[0]).toBe(10000);
      expect(deadlines.slice(1).map((deadline, index) => deadline - deadlines[index]!)).toEqual(
        Array.from({ length: deadlines.length - 1 }, () => gap),
      );
      const randomCalls = random.mock.calls.length;
      await host.close();
      time = 5000;
      host = startHost();
      await sleep(10);
      expect(readStarts().map(({ deadline }) => deadline)).toEqual(deadlines);
      expect(random).toHaveBeenCalledTimes(randomCalls);
      expect(errors).toEqual([]);
    } finally {
      await host?.close();
      random.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

it('uses the resume instant for dated catch-up without shifting published starts', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-dated-resume-'));
  let host: ReturnType<typeof createHostPlayback> | undefined;
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, {
      seed: 82,
      preset: 'short',
      mode: 'real-time',
      openingDate: '1970-01-01',
      calendarTimeZone: 'UTC',
    });
    db.exec('UPDATE scheduled_games SET scheduled_at=5000');
    let time = 0;
    const pacing = {
      pitchMs: 2000,
      slatePauseMs: 30000,
      now: () => time,
      wait: (ms: number, signal: AbortSignal) => sleep(Math.min(ms, 2), undefined, { signal }),
    };
    const errors: unknown[] = [];
    host = createHostPlayback(db, directory, pacing, 1500, (error) => errors.push(error), true);
    time = 100000;
    await host.resumeWorld(0);
    await vi.waitFor(() =>
      expect(
        db.prepare('SELECT max(cursor) AS cursor FROM league_game_runs').get()!.cursor,
      ).toBeGreaterThan(0),
    );
    await host.pauseWorld();
    expect(
      db.prepare("SELECT count(*) AS total FROM league_game_runs WHERE stage='warming'").get()!
        .total,
    ).toBe(0);
    expect(
      db.prepare('SELECT min(scheduled_at) AS instant FROM scheduled_games').get()!.instant,
    ).toBe(5000);
    expect(errors).toEqual([]);
  } finally {
    await host?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('keeps simulation stopped in maintenance mode without blocking maintenance or changing the saved world pause', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-maintenance-host-'));
  let host: ReturnType<typeof createHostPlayback> | undefined;
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed: 81, preset: 'short' });
    const errors: unknown[] = [];
    host = createHostPlayback(
      db,
      directory,
      { pitchMs: 0, slatePauseMs: 0 },
      1500,
      (error) => errors.push(error),
      false,
      true,
    );
    await host.scrubReady;
    await sleep(30);
    expect(host.paused()).toBe(false);
    expect(host.simulationsPaused()).toBe(true);
    expect(db.prepare('SELECT count(*) AS n FROM league_game_runs').get()?.n).toBe(0);
    expect(await host.exclusive(() => 'maintenance')).toBe('maintenance');
    await host.pauseWorld();
    await host.resumeWorld(0);
    expect(host.simulationsPaused()).toBe(true);
    await sleep(30);
    expect(db.prepare('SELECT count(*) AS n FROM league_game_runs').get()?.n).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await host?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
