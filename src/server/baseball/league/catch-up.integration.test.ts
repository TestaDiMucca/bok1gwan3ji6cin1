import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague, initializeInterleague } from './repository.ts';
import { catchUpLeagues, finishCatchUp, prepareCatchUp } from './catch-up.ts';
import { fastForwardLeague } from './running/slate-runner.ts';

it('moves a pending season and simulates only games through the fixed cutoff, including retries', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-catch-up-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, {
      seed: 21,
      preset: 'short',
      mode: 'monthly',
      openingDate: '2027-01',
      calendarTimeZone: 'UTC',
    });
    const firstDay = Date.parse('2026-12-01T12:00:00Z');
    expect(catchUpLeagues(db, firstDay)).toHaveLength(1);
    prepareCatchUp(db, 'continental', 'continental-1', firstDay);
    expect(db.prepare('SELECT opening_date FROM seasons').get()?.opening_date).toBe('2026-12');
    const first = Number(
      db.prepare('SELECT min(scheduled_at) AS start FROM scheduled_games').get()?.start,
    );
    const minute = new Date(first).getUTCHours() * 60 + new Date(first).getUTCMinutes();
    const restStart = (minute + 1439) % 1440;
    const restEnd = (minute + 1) % 1440;
    db.prepare(
      'INSERT INTO playback_settings(id,league_pitch_ms,round_pause_ms,exhibition_pitch_ms,warmup_ms,wrapup_ms,rest_start_minute,rest_end_minute,revision) VALUES(1,1500,30000,1500,10000,2000,?,?,1)',
    ).run(restStart, restEnd);
    expect(
      db.prepare('SELECT rest_start_minute,rest_end_minute FROM playback_settings').get(),
    ).toEqual({ rest_start_minute: restStart, rest_end_minute: restEnd });
    expect(first).toBeGreaterThan(firstDay);
    const advance = (instant: number) =>
      fastForwardLeague(db, join(directory, 'world.sqlite'), {
        leagueId: 'continental',
        limit: { kind: 'through-now', instant },
        signal: new AbortController().signal,
        slatePauseMs: 0,
      });
    expect(await advance(firstDay)).toBe(0);
    expect(await advance(first)).toBe(2);
    const retry = prepareCatchUp(db, 'continental', 'continental-1', first);
    expect(retry.cutoff).toBe(firstDay);
    expect(await advance(first)).toBe(0);
    finishCatchUp(db, ['continental-1']);
    expect(catchUpLeagues(db, first)).toHaveLength(0);
    expect(
      Number(
        db
          .prepare(
            'SELECT count(*) AS n FROM league_game_runs r JOIN scheduled_games g ON g.id=r.game_id WHERE g.scheduled_at>?',
          )
          .get(first)?.n,
      ),
    ).toBe(0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('moves paired seasons together and rejects started or changed calendars', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, {
    seed: 22,
    preset: 'full',
    mode: 'monthly',
    openingDate: '2027-01',
    calendarTimeZone: 'UTC',
  });
  const now = Date.parse('2026-12-09T12:00:00Z');
  expect(catchUpLeagues(db, now)).toHaveLength(2);
  db.prepare("UPDATE seasons SET started_at=1 WHERE id='coastal-1'").run();
  expect(catchUpLeagues(db, now)).toHaveLength(0);
  expect(() => prepareCatchUp(db, 'continental', 'continental-1', now)).toThrow();
  expect(db.prepare('SELECT DISTINCT opening_date FROM seasons').all()).toEqual([
    { opening_date: '2027-01' },
  ]);
  db.prepare("UPDATE seasons SET started_at=NULL WHERE id='coastal-1'").run();
  const ids = db
    .prepare('SELECT id, season_id, away_season_id FROM scheduled_games ORDER BY id')
    .all();
  prepareCatchUp(db, 'continental', 'continental-1', now);
  expect(db.prepare('SELECT DISTINCT opening_date FROM seasons').all()).toEqual([
    { opening_date: '2026-12' },
  ]);
  expect(
    db.prepare('SELECT id, season_id, away_season_id FROM scheduled_games ORDER BY id').all(),
  ).toEqual(ids);
});

it('does not offer ordinary current-month seasons for catch-up', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, {
    seed: 23,
    preset: 'short',
    mode: 'monthly',
    openingDate: '2026-12',
    calendarTimeZone: 'UTC',
  });
  const now = Date.parse('2026-12-09T12:00:00Z');
  expect(catchUpLeagues(db, now)).toHaveLength(0);
  expect(() => prepareCatchUp(db, 'continental', 'continental-1', now)).toThrow();
});
