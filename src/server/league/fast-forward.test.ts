import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/storage/database';
import { readClock } from './clock-repository.ts';
import { readStoredPlayoffs } from './playoff-repository.ts';
import { initializeInterleague, initializeLeague } from './repository.ts';
import { fastForwardLeague, type SimulationLimit } from './slate-runner.ts';

it('stops at the requested regular-season slate and then resumes through a champion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-fast-forward-'));
  try {
    using database = openLeagueDatabase(directory);
    const file = join(directory, 'world.sqlite');
    initializeLeague(database, { seed: 81, preset: 'short' });
    const advance = (limit: SimulationLimit) => fastForwardLeague(database, file, {
      leagueId: 'continental', signal: new AbortController().signal, slatePauseMs: 30_000, limit,
    });
    await expect(advance({ kind: 'through-now', instant: Date.now() })).rejects.toThrow(/monthly leagues/);
    await expect(advance({ kind: 'through-slate', slate: 7 })).rejects.toThrow(/between 1 and 6/);
    expect(await advance({ kind: 'through-slate', slate: 2 })).toBe(10);
    expect(readClock(database, 'continental-1')).toMatchObject({ slate: 3 });
    expect(readClock(database, 'continental-1')?.resumeAt).toBeGreaterThan(Date.now());
    const first = database.prepare('SELECT * FROM league_game_results ORDER BY game_id').all();
    expect(await advance({ kind: 'through-slate', slate: 2 })).toBe(0);
    expect(database.prepare('SELECT * FROM league_game_results ORDER BY game_id').all()).toEqual(first);
    expect(await advance({ kind: 'complete-season' })).toBeGreaterThan(20);
    expect(readStoredPlayoffs(database, 'continental-1')?.championId).toBeTruthy();
    expect(await advance({ kind: 'complete-season' })).toBe(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('uses the inclusive UTC invocation cutoff and keeps a partially eligible slate open', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-dated-forward-'));
  try {
    using database = openLeagueDatabase(directory);
    const file = join(directory, 'world.sqlite');
    initializeLeague(database, { league: 'coastal', seed: 81, preset: 'short', mode: 'real-time', openingDate: '2025-04-01' });
    const schedule = database.prepare('SELECT id, slate, scheduled_at AS due FROM scheduled_games ORDER BY slate, due').all();
    const first = schedule.filter(({ slate }) => slate === 1);
    const earliest = Number(first[0].due);
    const latest = Number(first.at(-1)?.due);
    const eligible = first.filter(({ due }) => due === earliest).length;
    expect(earliest).toBeLessThan(latest);
    const advance = (instant: number) => fastForwardLeague(database, file, {
      leagueId: 'coastal', signal: new AbortController().signal, slatePauseMs: 0, limit: { kind: 'through-now', instant },
    });
    expect(await advance(earliest - 1)).toBe(0);
    expect(await advance(earliest)).toBe(eligible);
    expect(readClock(database, 'coastal-1')?.slate).toBe(1);
    expect(await advance(earliest)).toBe(0);
    expect(await advance(latest)).toBe(first.length - eligible);
    expect(readClock(database, 'coastal-1')?.slate).toBe(2);
    expect(database.prepare('SELECT id, slate, scheduled_at AS due FROM scheduled_games ORDER BY slate, due').all()).toEqual(schedule);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('advances both regular-season clocks and records each interleague game once with home rules', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-paired-forward-'));
  try {
    using database = openLeagueDatabase(directory);
    const file = join(directory, 'world.sqlite');
    initializeInterleague(database, { seed: 81, preset: 'full' });
    const slate = Number(database.prepare('SELECT min(slate) AS first FROM scheduled_games WHERE away_season_id IS NOT NULL').get()?.first);
    const advance = () => fastForwardLeague(database, file, {
      leagueId: 'continental', signal: new AbortController().signal, slatePauseMs: 0, limit: { kind: 'through-slate', slate },
    });
    expect(await advance()).toBe(slate * 11);
    expect(await advance()).toBe(0);
    expect(readClock(database, 'continental-1')?.slate).toBe(slate + 1);
    expect(readClock(database, 'coastal-1')?.slate).toBe(slate + 1);
    const shared = database.prepare(`
      SELECT g.id, json_extract(run.inputs, '$.fixture.rules.automaticRunner') AS used,
             json_extract(home.rules, '$.regularSeasonAutomaticRunner') AS expected
      FROM scheduled_games g JOIN seasons home ON home.id = g.season_id
      JOIN league_game_runs run ON run.game_id = g.id JOIN league_game_results r ON r.game_id = g.id
      WHERE g.away_season_id IS NOT NULL
    `).all();
    expect(shared).toHaveLength(10);
    expect(shared.every(({ used, expected }) => used === expected)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 12_000);
