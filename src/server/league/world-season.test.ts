import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { LeagueDirectoryEntry, LeagueSlate } from '#models/league';
import { buildApp } from '#server/app';
import { openLeagueDatabase } from '#server/storage/database';
import { readStoredPlayoffs } from './playoff-repository.ts';
import { initializeInterleague, initializeLeague } from './repository.ts';

it('resumes two independent leagues and finishes both short-season brackets in the same world', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-world-'));
  const database = openLeagueDatabase(directory);
  initializeLeague(database, { seed: 81, preset: 'short' });
  initializeLeague(database, { seed: 92, preset: 'short', league: 'coastal' });
  let app = buildApp({ dataDirectory: directory, leaguePacing: { pitchMs: 15, slatePauseMs: 10 } });
  try {
    const catalog = (await app.inject('/api/leagues')).json<LeagueDirectoryEntry[]>();
    expect(catalog.map(({ id, clubCount }) => [id, clubCount])).toEqual([['coastal', 12], ['continental', 10]]);
    const checkpoint = database.prepare('SELECT min(r.cursor) AS cursor FROM league_game_runs r JOIN scheduled_games g ON g.id = r.game_id WHERE g.season_id = ?');
    const cursors = () => ['continental-1', 'coastal-1'].map((id) => Number(checkpoint.get(id)?.cursor ?? 0));
    await expect.poll(() => Math.min(...cursors()), { timeout: 3000 }).toBeGreaterThan(2);
    await app.close();
    const saved = cursors();
    expect(Math.min(...saved)).toBeGreaterThan(2);
    app = buildApp({ dataDirectory: directory, leaguePacing: { pitchMs: 0, slatePauseMs: 0 } });
    await expect.poll(() => ['continental-1', 'coastal-1'].filter((id) => readStoredPlayoffs(database, id)?.championId).length,
      { timeout: 10000 }).toBe(2);

    expect((await app.inject('/api/leagues/coastal/games/continental-1-regular-1-1')).statusCode).toBe(404);
    expect((await app.inject('/api/leagues/coastal/teams/north-1')).statusCode).toBe(404);
    expect((await app.inject('/api/leagues/unknown')).statusCode).toBe(404);

    const histories = database.prepare(`
      SELECT g.season_id AS id, sum(r.detail_retained) AS retained FROM league_game_results r
      JOIN scheduled_games g ON g.id = r.game_id GROUP BY g.season_id ORDER BY g.season_id
    `).all();
    expect(histories).toEqual([{ id: 'coastal-1', retained: 25 }, { id: 'continental-1', retained: 25 }]);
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
  const config = { seed: 2000, preset: 'full', mode: 'monthly', openingDate: '2028-02', calendarTimeZone: 'America/New_York' } as const;
  const app = buildApp({ dataDirectory: directory });
  try {
    expect(() => initializeInterleague(database, { ...config, preset: 'short' })).toThrow(/standalone/);
    expect(initializeInterleague(database, config).created).toBe(true);
    expect(initializeInterleague(database, config).created).toBe(false);
    expect(database.prepare('SELECT count(*) AS count FROM scheduled_games WHERE away_season_id IS NOT NULL').get()?.count).toBe(360);
    const match = database.prepare('SELECT slate, id FROM scheduled_games WHERE away_season_id IS NOT NULL ORDER BY slate LIMIT 1').get()!;
    const path = `/schedule?slate=${match.slate}`;
    const [first, second] = await Promise.all(['continental', 'coastal'].map(async (league) =>
      (await app.inject(`/api/leagues/${league}${path}`)).json<LeagueSlate>().games.find(({ id }) => id === match.id)));
    expect(first).toMatchObject({ interleague: true, scheduledAt: expect.any(Number), homeTimeZone: expect.any(String) });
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

it('keeps different modes independent and enforces one monthly time zone per world', () => {
  const database = openLeagueDatabase();
  try {
    initializeLeague(database, { seed: 81, preset: 'short', mode: 'monthly', openingDate: '2028-02', calendarTimeZone: 'America/New_York' });
    expect(() => initializeLeague(database, { league: 'coastal', seed: 92, preset: 'short', mode: 'monthly', openingDate: '2028-02',
      calendarTimeZone: 'America/Los_Angeles' })).toThrow(/America\/New_York/);
    initializeLeague(database, { league: 'coastal', seed: 92, preset: 'short', mode: 'real-time', openingDate: '2028-06-01' });
    expect(() => initializeInterleague(database, { seed: 2000, preset: 'full', mode: 'constant' })).toThrow(/existing league schedule/);
    expect(database.prepare('SELECT count(*) AS count FROM scheduled_games WHERE away_season_id IS NOT NULL').get()?.count).toBe(0);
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
    await expect.poll(async () => (await app.inject('/api/leagues/coastal')).json().season.progress.state).toBe('paused');
    await expect.poll(() => readStoredPlayoffs(database, 'continental-1')?.championId, { timeout: 8000 }).toBeTruthy();
    expect((await app.inject('/api/leagues/continental')).json().season.progress.state).toBe('complete');
  } finally {
    await app.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 10000);
