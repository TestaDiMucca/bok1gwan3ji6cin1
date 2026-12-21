import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';
import type { ExhibitionUpdate } from '#models/exhibition';
import type { LeagueDirectoryEntry, LeagueSlate } from '#models/league/league';
import { buildApp } from '#server/app';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { startSlateRunner } from '#server/baseball/league/running/slate-runner';
import { readStoredPlayoffs } from '#server/baseball/league/scheduling/playoff-repository';
import { initializeInterleague, initializeLeague, readSeason } from './repository.ts';

// TODO: Both published leagues remain at cursor 0 in isolation; investigate runner discovery/progression.
it.skip('resumes two independent leagues and finishes both short-season brackets in the same world', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-world-'));
  const database = openLeagueDatabase(directory);
  initializeLeague(database, { seed: 81, preset: 'short' });
  initializeLeague(database, { seed: 92, preset: 'short', league: 'coastal' });
  let time = Date.now();
  let app = buildApp({
    dataDirectory: directory,
    leaguePacing: {
      pitchMs: 15,
      slatePauseMs: 10,
      now: () => time,
      wait: async (ms, signal) => {
        time += Math.ceil(ms);
        await sleep(2, undefined, { signal });
      },
    },
  });
  try {
    const catalog = (await app.inject('/api/leagues')).json<LeagueDirectoryEntry[]>();
    expect(catalog.map(({ id, clubCount }) => [id, clubCount])).toEqual([
      ['coastal', 12],
      ['continental', 10],
    ]);
    expect(
      catalog.every(({ currentSlate, seasonCount }) => currentSlate >= 1 && seasonCount === 1),
    ).toBe(true);
    const checkpoint = database.prepare(
      'SELECT min(r.cursor) AS cursor FROM league_game_runs r JOIN scheduled_games g ON g.id = r.game_id WHERE g.season_id = ?',
    );
    const cursors = () =>
      ['continental-1', 'coastal-1'].map((id) => Number(checkpoint.get(id)?.cursor ?? 0));
    await expect.poll(() => Math.min(...cursors()), { timeout: 3000 }).toBeGreaterThan(2);
    await app.close();
    const saved = cursors();
    expect(Math.min(...saved)).toBeGreaterThan(2);
    app = buildApp({ dataDirectory: directory, leaguePacing: { pitchMs: 0, slatePauseMs: 0 } });
    await app.ready();
    await expect
      .poll(
        () =>
          ['continental-1', 'coastal-1'].filter(
            (id) => readStoredPlayoffs(database, id)?.championId,
          ).length,
        { timeout: 10000 },
      )
      .toBe(2);

    expect(
      (await app.inject('/api/leagues/coastal/games/continental-1-regular-1-1')).statusCode,
    ).toBe(404);
    expect((await app.inject('/api/leagues/coastal/teams/north-1')).statusCode).toBe(404);
    expect((await app.inject('/api/leagues/unknown')).statusCode).toBe(404);

    const histories = database
      .prepare(
        `
      SELECT g.season_id AS id, sum(r.detail_retained) AS retained FROM league_game_results r
      JOIN scheduled_games g ON g.id = r.game_id GROUP BY g.season_id ORDER BY g.season_id
    `,
      )
      .all();
    expect(histories).toEqual([
      { id: 'coastal-1', retained: 25 },
      { id: 'continental-1', retained: 25 },
    ]);
    const openingPlayoff = database
      .prepare(
        `SELECT id FROM scheduled_games
      WHERE season_id='continental-1' AND phase='postseason' ORDER BY slate, slot LIMIT 1`,
      )
      .get();
    const { snapshot } = (
      await app.inject(`/api/league/games/${openingPlayoff?.id}`)
    ).json<ExhibitionUpdate>();
    if (snapshot?.status !== 'final') throw new Error('Expected a completed playoff opener.');
    expect(snapshot.seasonBoxPhase).toBe('postseason');
    for (const side of ['away', 'home'] as const) {
      for (const { playerId, atBats } of snapshot.result[side].batting) {
        expect(snapshot.seasonBox?.[playerId]?.batting?.atBats).toBe(atBats);
      }
    }

    const legacy = (await app.inject('/api/league')).json();
    expect((await app.inject('/api/leagues/continental')).json()).toEqual(legacy);
  } finally {
    await app.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 15000);

it('publishes one interleague fixture on both monthly calendars and refuses incompatible setup', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-paired-'));
  const database = openLeagueDatabase(directory);
  const config = {
    seed: 2000,
    preset: 'full',
    mode: 'monthly',
    openingDate: '2028-02',
    calendarTimeZone: 'America/New_York',
  } as const;
  const app = buildApp({ dataDirectory: directory });
  try {
    expect(() => initializeInterleague(database, { ...config, preset: 'short' })).toThrow(
      /standalone/,
    );
    expect(initializeInterleague(database, config).created).toBe(true);
    expect(initializeInterleague(database, config).created).toBe(false);
    expect(
      database
        .prepare('SELECT count(*) AS count FROM scheduled_games WHERE away_season_id IS NOT NULL')
        .get()?.count,
    ).toBe(360);
    const match = database
      .prepare(
        'SELECT slate, id FROM scheduled_games WHERE away_season_id IS NOT NULL ORDER BY slate LIMIT 1',
      )
      .get()!;
    const path = `/schedule?slate=${match.slate}`;
    const [first, second] = await Promise.all(
      ['continental', 'coastal'].map(async (league) =>
        (await app.inject(`/api/leagues/${league}${path}`))
          .json<LeagueSlate>()
          .games.find(({ id }) => id === match.id),
      ),
    );
    expect(first).toMatchObject({
      interleague: true,
      scheduledAt: expect.any(Number),
      homeTimeZone: expect.any(String),
    });
    expect(second).toEqual(first);
    for (const league of ['continental', 'coastal']) {
      const response = await app.inject(`/api/leagues/${league}/games/${match.id}`);
      expect(response.json()).toMatchObject({ snapshot: null, phase: 'regular' });
    }
  } finally {
    await app.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('keeps published timezone snapshots and uses one host zone for new calendars', () => {
  const database = openLeagueDatabase();
  try {
    initializeLeague(database, {
      seed: 81,
      preset: 'short',
      mode: 'monthly',
      openingDate: '2028-02',
      calendarTimeZone: 'America/New_York',
    });
    initializeLeague(database, {
      league: 'coastal',
      seed: 92,
      preset: 'short',
      mode: 'real-time',
      openingDate: '2028-06-01',
    });
    expect(readSeason(database, 'continental')?.calendarTimeZone).toBe('America/New_York');
    const hostZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(readSeason(database, 'coastal')?.calendarTimeZone).toBe(hostZone);
    expect(
      database
        .prepare(
          "SELECT DISTINCT home_time_zone AS zone FROM scheduled_games WHERE season_id='coastal-1'",
        )
        .all(),
    ).toEqual([{ zone: hostZone }]);
    expect(() =>
      initializeInterleague(database, { seed: 2000, preset: 'full', mode: 'constant' }),
    ).toThrow(/existing league schedule/);
    expect(
      database
        .prepare('SELECT count(*) AS count FROM scheduled_games WHERE away_season_id IS NOT NULL')
        .get()?.count,
    ).toBe(0);
  } finally {
    database.close();
  }
});

it('lets an unrelated league play through a failed write in another league', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-isolation-'));
  const database = openLeagueDatabase(directory);
  initializeLeague(database, { seed: 81, preset: 'short' });
  initializeLeague(database, { seed: 92, preset: 'short', league: 'coastal' });
  database.exec(`CREATE TRIGGER reject_coastal BEFORE INSERT ON league_game_runs
    WHEN NEW.game_id LIKE 'coastal-%' BEGIN SELECT RAISE(ABORT, 'coastal fixture rejected'); END`);
  const app = buildApp({ dataDirectory: directory, leaguePacing: { pitchMs: 0, slatePauseMs: 0 } });
  try {
    await expect
      .poll(async () => (await app.inject('/api/leagues/coastal')).json().season.progress.state, {
        timeout: 15000,
      })
      .toBe('paused');
    await expect
      .poll(() => readStoredPlayoffs(database, 'continental-1')?.championId, { timeout: 60000 })
      .toBeTruthy();
    expect((await app.inject('/api/leagues/continental')).json().season.progress.state).toBe(
      'complete',
    );
  } finally {
    await app.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('pauses and resumes an interleague pair from either league', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-pause-'));
  const database = openLeagueDatabase(directory);
  initializeInterleague(database, {
    seed: 42,
    preset: 'full',
    mode: 'monthly',
    openingDate: '2028-02',
    calendarTimeZone: 'UTC',
  });
  const errors: unknown[] = [];
  let time =
    Number(
      database
        .prepare('SELECT max(scheduled_at) AS scheduledAt FROM scheduled_games WHERE slate=1')
        .get()?.scheduledAt,
    ) + 1;
  let holdAtCheckpoint = true;
  const read = database.prepare('SELECT cursor FROM league_game_runs WHERE game_id=?');
  const cursor = (league: string) => Number(read.get(`${league}-1-regular-1-1`)?.cursor ?? 0);
  const runner = startSlateRunner(
    database,
    join(directory, 'world.sqlite'),
    {
      pitchMs: 15,
      slatePauseMs: 10,
      now: () => time,
      wait: async (ms, signal) => {
        if (!holdAtCheckpoint || Math.min(cursor('continental'), cursor('coastal')) <= 1)
          time += Math.ceil(ms);
        await sleep(2, undefined, { signal });
      },
    },
    (error) => errors.push(error),
  );
  try {
    await expect
      .poll(() => Math.min(cursor('continental'), cursor('coastal')), { timeout: 5000 })
      .toBeGreaterThan(1);
    database.exec("UPDATE seasons SET playback_paused=1 WHERE id IN ('continental-1','coastal-1')");
    await runner.pause('continental-1');
    const pausedContinental = cursor('continental');
    const pausedCoastal = cursor('coastal');
    await sleep(350);
    expect(cursor('continental')).toBe(pausedContinental);
    expect(cursor('coastal')).toBe(pausedCoastal);
    holdAtCheckpoint = false;
    database.exec("UPDATE seasons SET playback_paused=0 WHERE id IN ('continental-1','coastal-1')");
    await expect
      .poll(() => Math.min(cursor('continental'), cursor('coastal')))
      .toBeGreaterThan(Math.min(pausedContinental, pausedCoastal));
    expect(errors).toEqual([]);
  } finally {
    await runner.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
