import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { recordPlaybackPause, resumePlaybackTiming } from './world-pause-timing.ts';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeInterleague } from '#server/baseball/league/repository';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE seasons(id TEXT PRIMARY KEY,scheduling_mode TEXT);
    CREATE TABLE league_clock(season_id TEXT,resume_at INTEGER);
    CREATE TABLE scheduled_games(id TEXT PRIMARY KEY,season_id TEXT,scheduled_at INTEGER);
    CREATE TABLE league_game_runs(game_id TEXT,next_play_at INTEGER,stage_until INTEGER,inputs TEXT,snapshot TEXT,cursor INTEGER);
    INSERT INTO seasons VALUES('constant','constant'),('dated','real-time'),('monthly','monthly');
    INSERT INTO league_clock VALUES('constant',1500),('dated',1500),('monthly',1500);
    INSERT INTO scheduled_games VALUES('pitch','constant',NULL),('warmup','constant',NULL),('dated','dated',1000),('monthly','monthly',1000);
    INSERT INTO league_game_runs VALUES('pitch',1200,NULL,'frozen','snapshot',4),('warmup',2000,2000,'frozen','snapshot',0),('dated',1200,NULL,'frozen','snapshot',4),('monthly',1200,NULL,'frozen','snapshot',4);`);
  return db;
}

it('shifts constant pitch, stage and round delays once while retaining dated calendars and frozen checkpoints', () => {
  using db = fixture();
  expect(recordPlaybackPause(db, 1000)).toBe(1000);
  expect(recordPlaybackPause(db, 1100)).toBe(1000);
  expect(resumePlaybackTiming(db, 1000, 101000)).toBe(true);
  expect(resumePlaybackTiming(db, 1000, 201000)).toBe(false);
  expect(
    db
      .prepare('SELECT game_id,next_play_at,stage_until FROM league_game_runs ORDER BY game_id')
      .all(),
  ).toEqual([
    { game_id: 'dated', next_play_at: 1200, stage_until: null },
    { game_id: 'monthly', next_play_at: 1200, stage_until: null },
    { game_id: 'pitch', next_play_at: 101200, stage_until: null },
    { game_id: 'warmup', next_play_at: 102000, stage_until: 102000 },
  ]);
  expect(db.prepare('SELECT * FROM league_clock ORDER BY season_id').all()).toEqual([
    { season_id: 'constant', resume_at: 101500 },
    { season_id: 'dated', resume_at: 1500 },
    { season_id: 'monthly', resume_at: 1500 },
  ]);
  expect(
    db
      .prepare(
        "SELECT count(*) AS total FROM league_game_runs WHERE inputs='frozen' AND snapshot='snapshot'",
      )
      .get()!.total,
  ).toBe(4);
  expect(
    db.prepare('SELECT scheduled_at FROM scheduled_games WHERE id=?').get('dated')!.scheduled_at,
  ).toBe(1000);
  expect(recordPlaybackPause(db, 101000)).toBe(101000);
  expect(resumePlaybackTiming(db, 101000, 102000)).toBe(true);
  expect(
    db.prepare("SELECT next_play_at FROM league_game_runs WHERE game_id='pitch'").get()!
      .next_play_at,
  ).toBe(102200);
});

it('resumes overdue constant timers once immediately instead of retaining a paused backlog', () => {
  using db = fixture();
  recordPlaybackPause(db, 3000);
  resumePlaybackTiming(db, 3000, 10000);
  expect(
    db.prepare("SELECT next_play_at FROM league_game_runs WHERE game_id='pitch'").get()!
      .next_play_at,
  ).toBe(10000);
  expect(
    db.prepare("SELECT resume_at FROM league_clock WHERE season_id='constant'").get()!.resume_at,
  ).toBe(10000);
});

it('shifts both constant interleague clocks and the shared game once without changing checkpoints or calendar credits', () => {
  using db = openLeagueDatabase();
  initializeInterleague(db, { seed: 81, preset: 'full', mode: 'constant' });
  const shared = db
    .prepare(
      'SELECT id,season_id,away_season_id FROM scheduled_games WHERE away_season_id IS NOT NULL LIMIT 1',
    )
    .get()!;
  const clock = db.prepare(
    'INSERT INTO league_clock(season_id,slate,resume_at) VALUES(?,1,?) ON CONFLICT(season_id) DO UPDATE SET resume_at=excluded.resume_at',
  );
  clock.run(shared.season_id, 5000);
  clock.run(shared.away_season_id, 6000);
  const inputs = '{"fixture":"frozen shared game"}';
  const snapshot = '{"checkpoint":"saved"}';
  db.prepare(
    `INSERT INTO league_game_runs(game_id,inputs,snapshot,cursor,status,inning,batting,away_runs,home_runs,away_hits,home_hits,away_errors,home_errors,next_play_at)
    VALUES(?,?,?,7,'live',2,'away',1,0,2,0,0,0,2500)`,
  ).run(shared.id, inputs, snapshot);
  const credits = () =>
    db
      .prepare(
        'SELECT calendar_season_id FROM season_schedule WHERE id=? ORDER BY calendar_season_id',
      )
      .all(shared.id);
  const before = credits();
  expect(before).toHaveLength(2);
  recordPlaybackPause(db, 1000);
  expect(resumePlaybackTiming(db, 1000, 51000)).toBe(true);
  expect(resumePlaybackTiming(db, 1000, 101000)).toBe(false);
  expect(
    db.prepare('SELECT resume_at FROM league_clock WHERE season_id=?').get(shared.season_id)!
      .resume_at,
  ).toBe(55000);
  expect(
    db.prepare('SELECT resume_at FROM league_clock WHERE season_id=?').get(shared.away_season_id)!
      .resume_at,
  ).toBe(56000);
  expect(
    db
      .prepare('SELECT inputs,snapshot,cursor,next_play_at FROM league_game_runs WHERE game_id=?')
      .get(shared.id),
  ).toEqual({ inputs, snapshot, cursor: 7, next_play_at: 52500 });
  expect(credits()).toEqual(before);
  expect(
    db.prepare('SELECT count(*) AS total FROM league_game_results WHERE game_id=?').get(shared.id)!
      .total,
  ).toBe(0);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
