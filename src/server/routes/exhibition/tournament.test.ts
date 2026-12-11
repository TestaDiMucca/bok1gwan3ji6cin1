import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildApp } from '#server/app';
import type { PlayoffBracket } from '#models/league/playoffs';
import { openLeagueDatabase } from '#server/storage/database';

it('shares one manually started mini tournament in memory and resets it on restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-tournament-'));
  const options = { dataDirectory: directory, exhibitionPitchMs: 0 };
  const path = '/api/exhibition/tournament';
  let app = buildApp(options);
  try {
    const initial = (await app.inject(path)).json();
    expect(initial).toMatchObject({ state: 'waiting' });
    expect((await app.inject(`${path}/games/semifinal-1-1`)).statusCode).toBe(404);
    const start = () => app.inject({ method: 'POST', url: `${path}/start` });
    const starts = await Promise.all([start(), start()]);
    expect(starts.map((response) => response.json().state)).toEqual(['playing', 'playing']);
    await expect
      .poll(async () => (await app.inject(path)).json().state, { timeout: 5_000 })
      .toBe('complete');
    const { bracket } = (await app.inject(path)).json() as { bracket: PlayoffBracket };
    expect(bracket.champion).toBeDefined();
    expect(bracket.series.map(({ bestOf }) => bestOf)).toEqual([1, 1, 3]);
    const final = bracket.series.at(-1)?.games.at(-1);
    expect(final).toBeDefined();
    const result = (await app.inject(`${path}/games/${final!.id}?after=0`)).json();
    expect(result).toMatchObject({
      phase: 'postseason',
      snapshot: { status: 'final', rules: { regulationInnings: 3, automaticRunner: false } },
    });
    expect((await app.inject('/api/exhibition')).json()).toMatchObject({
      snapshot: { status: 'waiting' },
    });
    const database = openLeagueDatabase(directory);
    try {
      expect(database.prepare('SELECT count(*) AS count FROM scheduled_games').get()?.count).toBe(
        0,
      );
      expect(database.prepare('SELECT count(*) AS count FROM season_playoffs').get()?.count).toBe(
        0,
      );
    } finally {
      database.close();
    }
    await app.close();
    app = buildApp(options);
    expect((await app.inject(path)).json()).toEqual(initial);
    expect((await app.inject(`${path}/games/${final!.id}`)).statusCode).toBe(404);
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 10_000);

it('changes the tournament size before the start and plays an eight-club bracket to a champion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-tournament-'));
  const app = buildApp({ dataDirectory: directory, exhibitionPitchMs: 0 });
  const path = '/api/exhibition/tournament';
  try {
    const put = (teams: number) => app.inject({ method: 'PUT', url: path, payload: { teams } });
    expect((await put(3)).statusCode).toBe(400);
    const resized = (await put(8)).json() as { teams: number; bracket: PlayoffBracket };
    expect(resized.teams).toBe(8);
    expect(resized.bracket.series.map(({ round }) => round)).toEqual([
      ...Array(4).fill('quarterfinal'),
      'semifinal',
      'semifinal',
      'final',
    ]);
    await app.inject({ method: 'POST', url: `${path}/start` });
    expect((await put(4)).statusCode).toBe(409);
    await expect
      .poll(async () => (await app.inject(path)).json().state, { timeout: 20_000 })
      .toBe('complete');
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 30_000);
