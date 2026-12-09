import type { DatabaseSync } from 'node:sqlite';

export function fieldPresentationSchema(db: DatabaseSync): void {
  const settings = db.prepare("SELECT sql FROM sqlite_schema WHERE name='playback_settings'").get();
  if (!String(settings?.sql).includes('warmup_ms BETWEEN 5000 AND 60000')) {
    db.exec(`ALTER TABLE playback_settings RENAME COLUMN warmup_ms TO old_warmup_ms;
      ALTER TABLE playback_settings ADD COLUMN warmup_ms INTEGER NOT NULL DEFAULT 10000 CHECK(warmup_ms BETWEEN 5000 AND 60000);
      UPDATE playback_settings SET warmup_ms=CASE WHEN old_warmup_ms<5000 THEN 10000 ELSE old_warmup_ms END;
      ALTER TABLE playback_settings DROP COLUMN old_warmup_ms;`);
  }
  const runs = db.prepare('PRAGMA table_info(league_game_runs)').all();
  if (!runs.some(({ name }) => name === 'next_play_at'))
    db.exec('ALTER TABLE league_game_runs ADD COLUMN next_play_at INTEGER');
}
