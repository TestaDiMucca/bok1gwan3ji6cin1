import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/storage/database';
import { createWriteQueue } from '#server/storage/write-queue';
import { readClock } from '#server/league/clock-repository';
import { readStoredPlayoffs } from '#server/league/scheduling/playoff-repository';
import { readInjuredList, simulatedInjuryWrite } from '#server/league/workload/injured-list';
import { initializeInterleague, initializeLeague } from '#server/league/repository';
import { fastForwardLeague, type SimulationLimit } from './slate-runner.ts';

it('stops at the requested regular-season slate and then resumes through a champion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-fast-forward-'));
  try {
    using database = openLeagueDatabase(directory);
    const file = join(directory, 'world.sqlite');
    initializeLeague(database, { seed: 81, preset: 'short' });
    const advance = (limit: SimulationLimit) =>
      fastForwardLeague(database, file, {
        leagueId: 'continental',
        signal: new AbortController().signal,
        slatePauseMs: 30_000,
        limit,
      });
    await expect(advance({ kind: 'through-now', instant: Date.now() })).rejects.toThrow(
      /monthly leagues/,
    );
    await expect(advance({ kind: 'through-slate', slate: 7 })).rejects.toThrow(/between 1 and 6/);
    expect(await advance({ kind: 'through-slate', slate: 2 })).toBe(10);
    expect(readClock(database, 'continental-1')).toMatchObject({ slate: 3 });
    expect(readClock(database, 'continental-1')?.resumeAt).toBeGreaterThan(Date.now());
    const first = database.prepare('SELECT * FROM league_game_results ORDER BY game_id').all();
    expect(first.every(({ pitching_decisions }) => typeof pitching_decisions === 'string')).toBe(
      true,
    );
    expect(await advance({ kind: 'through-slate', slate: 2 })).toBe(0);
    expect(database.prepare('SELECT * FROM league_game_results ORDER BY game_id').all()).toEqual(
      first,
    );
    expect(await advance({ kind: 'complete-season' })).toBeGreaterThan(20);
    const expired = database
      .prepare(
        `SELECT count(*) AS total FROM league_game_results
      WHERE detail_retained=0 AND pitching_decisions IS NOT NULL`,
      )
      .get();
    expect(Number(expired?.total)).toBeGreaterThan(0);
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
    initializeLeague(database, {
      league: 'coastal',
      seed: 81,
      preset: 'short',
      mode: 'real-time',
      openingDate: '2025-04-01',
    });
    const schedule = database
      .prepare('SELECT id, slate, scheduled_at AS due FROM scheduled_games ORDER BY slate, due')
      .all();
    const first = schedule.filter(({ slate }) => slate === 1);
    const earliest = Number(first[0].due);
    const latest = Number(first.at(-1)?.due);
    const eligible = first.filter(({ due }) => due === earliest).length;
    expect(earliest).toBeLessThan(latest);
    const advance = (instant: number) =>
      fastForwardLeague(database, file, {
        leagueId: 'coastal',
        signal: new AbortController().signal,
        slatePauseMs: 0,
        limit: { kind: 'through-now', instant },
      });
    expect(await advance(earliest - 1)).toBe(0);
    expect(await advance(earliest)).toBe(eligible);
    expect(readClock(database, 'coastal-1')?.slate).toBe(1);
    expect(await advance(earliest)).toBe(0);
    expect(await advance(latest)).toBe(first.length - eligible);
    expect(readClock(database, 'coastal-1')?.slate).toBe(2);
    expect(
      database
        .prepare('SELECT id, slate, scheduled_at AS due FROM scheduled_games ORDER BY slate, due')
        .all(),
    ).toEqual(schedule);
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
    const slate = Number(
      database
        .prepare('SELECT min(slate) AS first FROM scheduled_games WHERE away_season_id IS NOT NULL')
        .get()?.first,
    );
    const advance = (through = slate) =>
      fastForwardLeague(database, file, {
        leagueId: 'continental',
        signal: new AbortController().signal,
        slatePauseMs: 0,
        limit: { kind: 'through-slate', slate: through },
      });
    expect(await advance()).toBe(slate * 11);
    expect(await advance()).toBe(0);
    expect(readClock(database, 'continental-1')?.slate).toBe(slate + 1);
    expect(readClock(database, 'coastal-1')?.slate).toBe(slate + 1);
    const shared = database
      .prepare(
        `
      SELECT g.id, json_extract(run.inputs, '$.fixture.rules.automaticRunner') AS used,
             json_extract(home.rules, '$.regularSeasonAutomaticRunner') AS expected
      FROM scheduled_games g JOIN seasons home ON home.id = g.season_id
      JOIN league_game_runs run ON run.game_id = g.id JOIN league_game_results r ON r.game_id = g.id
      WHERE g.away_season_id IS NOT NULL
    `,
      )
      .all();
    expect(shared).toHaveLength(10);
    expect(shared.every(({ used, expected }) => used === expected)).toBe(true);

    const id = String(shared[0].id);
    const clubs = database
      .prepare('SELECT away_team_id AS away, home_team_id AS home FROM scheduled_games WHERE id=?')
      .get(id)!;
    const selected = (['away', 'home'] as const).map((side) => {
      const clubId = String(clubs[side]);
      const unavailable = new Set(readInjuredList(database, clubId).map(({ id }) => id));
      const { id: playerId } = database
        .prepare("SELECT id FROM roster_players WHERE team_id=? AND role='batter' ORDER BY slot")
        .all(clubId)
        .find(({ id }) => !unavailable.has(String(id)))!;
      return { clubId, playerId: String(playerId), side };
    });
    const writes = selected.map(({ playerId, side }) =>
      simulatedInjuryWrite(id, {
        playerId,
        side,
        role: 'batter',
        gamesOut: 2,
        inning: 9,
        batting: side,
        sequence: 300,
        afterPlateAppearances: 80,
      }),
    );
    const writer = createWriteQueue(file);
    try {
      await writer.write([...writes, ...writes]);
    } finally {
      await writer.close();
    }
    expect(
      database
        .prepare(
          'SELECT count(*) AS injuries FROM club_injuries WHERE originating_game_id=? AND games_out=2',
        )
        .get(id)?.injuries,
    ).toBe(2);
    await advance(slate + 1);
    for (const { clubId, playerId } of selected) {
      expect(
        readInjuredList(database, clubId).find(({ id }) => id === playerId)?.gamesRemaining,
      ).toBe(1);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 12_000);
