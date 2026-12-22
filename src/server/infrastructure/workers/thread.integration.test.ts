import { createWriteQueue, type WriteOperation } from '#server/infrastructure/storage/write-queue';
import { expect, it } from 'vitest';
import { WorldMapValidationError } from '#errors/custom-errors';
import { runAdminTask } from './admin-runner.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { createWorldReads } from './world-reads.ts';
import { executePreview } from './previews.ts';
import { initializeLeague } from '#server/baseball/league/repository';
import { prepareCatchUp } from '#server/baseball/league/catch-up';
import { readPlaybackSettings } from '#server/application/management/playback-settings';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { CheckpointMismatchError } from '#errors/custom-errors';

it('returns worker results and restores validation errors across the channel', async () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 480"><g id="land"><polygon points="20,20 920,20 920,460 20,460"/></g></svg>';
  const result = await runAdminTask({ kind: 'map', svg });
  expect(result.land).toHaveLength(1);
  await expect(
    runAdminTask({ kind: 'map', svg: svg.replace('id="land"', 'id="other"') }),
  ).rejects.toBeInstanceOf(WorldMapValidationError);
});

it('cancels a worker catch-up without marking the season published', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'catch-up-worker-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, {
      seed: 21,
      preset: 'short',
      mode: 'monthly',
      openingDate: '2027-01',
      calendarTimeZone: 'UTC',
    });
    const cutoff = Date.parse('2026-12-01T12:00:00Z');
    prepareCatchUp(db, 'continental', 'continental-1', cutoff);
    const settings = readPlaybackSettings(db, {
      leaguePitchMs: 2000,
      roundPauseMs: 30000,
      exhibitionPitchMs: 1500,
      warmupMs: 10000,
      wrapupMs: 2000,
    });
    const abort = new AbortController();
    const task = runAdminTask(
      {
        kind: 'catch-up',
        directory,
        settings,
        leagueId: 'continental',
        seasonId: 'continental-1',
        cutoff,
      },
      undefined,
      abort.signal,
    );
    abort.abort();
    await task;
    expect(db.prepare('SELECT cutoff FROM league_catch_up').get()?.cutoff).toBe(cutoff);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('preserves checkpoint mismatch identity across the catch-up worker', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'catch-up-checkpoint-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, {
      seed: 21,
      preset: 'short',
      mode: 'monthly',
      openingDate: '2027-01',
      calendarTimeZone: 'UTC',
    });
    prepareCatchUp(db, 'continental', 'continental-1', Date.parse('2026-12-01T12:00:00Z'));
    const cutoff = Number(
      db.prepare('SELECT min(scheduled_at) AS at FROM scheduled_games').get()?.at,
    );
    db.prepare('UPDATE league_catch_up SET cutoff=?').run(cutoff);
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: 'continental',
      limit: { kind: 'through-now', instant: cutoff },
      signal: new AbortController().signal,
      slatePauseMs: 0,
    });
    const game = db.prepare('SELECT game_id,snapshot FROM league_game_runs LIMIT 1').get()!;
    const snapshot = JSON.parse(String(game.snapshot));
    snapshot.position.inning++;
    db.prepare("UPDATE league_game_runs SET status='live',snapshot=? WHERE game_id=?").run(
      JSON.stringify(snapshot),
      String(game.game_id),
    );
    const settings = readPlaybackSettings(db, {
      leaguePitchMs: 2000,
      roundPauseMs: 30000,
      exhibitionPitchMs: 1500,
      warmupMs: 10000,
      wrapupMs: 2000,
    });
    const error = await runAdminTask({
      kind: 'catch-up',
      directory,
      settings,
      leagueId: 'continental',
      seasonId: 'continental-1',
      cutoff,
    }).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(CheckpointMismatchError);
    expect(error).toMatchObject({ gameId: game.game_id });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('serves both world projections and sees committed changes on the next request', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'world-read-worker-'));
  const db = openLeagueDatabase(directory);
  const reads = createWorldReads(db, directory);
  try {
    const [spectator, management] = await Promise.all([reads.load(false), reads.load(true)]);
    expect(spectator).not.toHaveProperty('pools');
    expect(management).toHaveProperty('pools');
    expect(await reads.preview({ kind: 'options' })).toMatchObject({ cities: [], parks: [] });
    const preview = {
      kind: 'creation',
      input: { id: 'worker-preview', template: 'empty', seed: 42 },
    } as const;
    expect(await reads.preview(preview)).toEqual(executePreview(db, preview));
    await expect(reads.preview({ kind: 'bulk', count: '0' })).rejects.toMatchObject({
      statusCode: 400,
    });
    db.prepare('UPDATE world_settings SET name=? WHERE id=1').run('Updated world');
    expect((await reads.load(false)).name).toBe('Updated world');
    await reads.close();
    await expect(reads.load(false)).rejects.toThrow('closed');
  } finally {
    await reads.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('routes concurrent catch-ups and live writes through the same world writer', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'shared-catch-up-'));
  const db = openLeagueDatabase(directory);
  const writer = createWriteQueue(join(directory, 'world.sqlite'));
  try {
    const options = {
      seed: 21,
      preset: 'short' as const,
      mode: 'monthly' as const,
      openingDate: '2027-01',
      calendarTimeZone: 'UTC',
    };
    initializeLeague(db, { ...options, league: 'continental' });
    initializeLeague(db, { ...options, league: 'coastal' });
    const firstDay = Date.parse('2026-12-01T12:00:00Z');
    prepareCatchUp(db, 'continental', 'continental-1', firstDay);
    prepareCatchUp(db, 'coastal', 'coastal-1', firstDay);
    const cutoff = Number(
      db
        .prepare(
          `
      SELECT max(first) AS at FROM (
        SELECT min(scheduled_at) AS first FROM scheduled_games GROUP BY season_id
      )
    `,
        )
        .get()?.at,
    );
    db.prepare('UPDATE league_catch_up SET cutoff=?').run(cutoff);
    const settings = readPlaybackSettings(db, {
      leaguePitchMs: 2000,
      roundPauseMs: 30000,
      exhibitionPitchMs: 1500,
      warmupMs: 10000,
      wrapupMs: 2000,
    });
    const operations: WriteOperation[] = [];
    const shared = {
      ...writer,
      writeResult: (input: readonly WriteOperation[]) => {
        operations.push(...input);
        return writer.writeResult(input);
      },
    };
    const results = await Promise.all([
      ...['continental', 'coastal'].map((leagueId) =>
        runAdminTask(
          {
            kind: 'catch-up',
            directory,
            settings,
            leagueId,
            seasonId: leagueId + '-1',
            cutoff,
          },
          undefined,
          undefined,
          shared,
        ),
      ),
      shared.writeResult([
        { sql: 'UPDATE playback_settings SET revision=revision WHERE id=1', values: [] },
      ]),
    ]);
    expect(operations.filter((op) => 'catchUpPrepare' in op)).toHaveLength(2);
    expect(
      operations.filter((op) => 'publication' in op && op.publication.kind === 'finish-catch-up'),
    ).toHaveLength(2);
    const total = Number(db.prepare('SELECT count(*) AS n FROM league_game_results').get()?.n);
    expect(total).toBeGreaterThan(0);
    expect(
      results
        .slice(0, 2)
        .reduce<number>((sum, result) => sum + (result as { finalized: number }).finalized, 0),
    ).toBe(total);
    expect(db.prepare('SELECT count(*) AS n FROM league_catch_up').get()?.n).toBe(0);
  } finally {
    await writer.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
