import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '#server/infrastructure/storage/database';

function initialize(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS world_playback_lifecycle (
    id INTEGER PRIMARY KEY CHECK(id=1), paused_at INTEGER, resumed_at INTEGER
  ) STRICT;
  INSERT INTO world_playback_lifecycle(id) VALUES(1) ON CONFLICT DO NOTHING;`);
}

export function recordPlaybackPause(db: DatabaseSync, pausedAt: number): number {
  initialize(db);
  const previous = db
    .prepare('SELECT paused_at,resumed_at FROM world_playback_lifecycle WHERE id=1')
    .get()!;
  if (typeof previous.paused_at === 'number' && previous.resumed_at === null)
    return previous.paused_at;
  db.prepare('UPDATE world_playback_lifecycle SET paused_at=?,resumed_at=NULL WHERE id=1').run(
    pausedAt,
  );
  return pausedAt;
}

/** Consume a pause once. Only constant-play deadlines move; published dates remain fixed. */
export function resumePlaybackTiming(db: DatabaseSync, pausedAt: number, now: number): boolean {
  initialize(db);
  return inTransaction(db, () => {
    const previous = db
      .prepare('SELECT paused_at,resumed_at FROM world_playback_lifecycle WHERE id=1')
      .get()!;
    if (previous.paused_at === pausedAt && previous.resumed_at !== null) return false;
    const elapsed = Math.max(0, now - pausedAt);
    db.prepare(
      `UPDATE league_clock SET resume_at=max(resume_at,?)+?
      WHERE resume_at>0 AND season_id IN (SELECT id FROM seasons WHERE scheduling_mode='constant')`,
    ).run(pausedAt, elapsed);
    db.prepare(
      `UPDATE league_game_runs SET
      next_play_at=CASE WHEN next_play_at IS NULL THEN NULL ELSE max(next_play_at,?)+? END,
      stage_until=CASE WHEN stage_until IS NULL THEN NULL ELSE max(stage_until,?)+? END
      WHERE game_id IN (SELECT g.id FROM scheduled_games g JOIN seasons s ON s.id=g.season_id WHERE s.scheduling_mode='constant')
      AND (next_play_at IS NOT NULL OR stage_until IS NOT NULL)`,
    ).run(pausedAt, elapsed, pausedAt, elapsed);
    db.prepare('UPDATE world_playback_lifecycle SET paused_at=?,resumed_at=? WHERE id=1').run(
      pausedAt,
      now,
    );
    return true;
  });
}
