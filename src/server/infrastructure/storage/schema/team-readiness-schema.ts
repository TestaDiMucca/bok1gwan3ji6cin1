import type { DatabaseSync } from 'node:sqlite';
import { initializeReadiness } from '#server/baseball/players/readiness/repository';

/** One migration step for Slice 9 work packs 1 and 2. */
export function teamReadinessSchema(db: DatabaseSync): void {
  db.exec(`
    ALTER TABLE leagues ADD COLUMN classification TEXT NOT NULL DEFAULT 'sun' CHECK(classification IN ('sun','earth','moon'));
    ALTER TABLE leagues ADD COLUMN class_locked INTEGER NOT NULL DEFAULT 0 CHECK(class_locked IN (0,1));
    ALTER TABLE leagues ADD COLUMN motto TEXT NOT NULL DEFAULT '' CHECK(length(motto)<=160);
    ALTER TABLE teams ADD COLUMN motto TEXT NOT NULL DEFAULT '' CHECK(length(motto)<=160);
    ALTER TABLE seasons ADD COLUMN classification TEXT NOT NULL DEFAULT 'sun' CHECK(classification IN ('sun','earth','moon'));
    ALTER TABLE season_league_branding ADD COLUMN motto TEXT NOT NULL DEFAULT '';
    ALTER TABLE season_club_branding ADD COLUMN motto TEXT NOT NULL DEFAULT '';
    UPDATE leagues SET class_locked=1 WHERE id IN (
      SELECT s.league_id FROM seasons s JOIN scheduled_games g ON g.season_id=s.id OR g.away_season_id=s.id
      JOIN league_game_runs r ON r.game_id=g.id);
    CREATE TRIGGER lock_started_class AFTER INSERT ON league_game_runs BEGIN
      UPDATE leagues SET class_locked=1 WHERE id IN (
        SELECT s.league_id FROM seasons s JOIN scheduled_games g ON g.season_id=s.id OR g.away_season_id=s.id WHERE g.id=NEW.game_id);
    END;
    CREATE TABLE player_readiness (
      player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      potential REAL NOT NULL CHECK(potential BETWEEN 0 AND 1),
      readiness REAL NOT NULL CHECK(readiness BETWEEN -0.5 AND 0.25),
      peak REAL NOT NULL CHECK(peak BETWEEN -0.5 AND 0.25),
      policy_version INTEGER NOT NULL CHECK(policy_version=1),
      revision INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE readiness_sources (
      game_id TEXT PRIMARY KEY REFERENCES league_game_results(game_id) ON DELETE CASCADE
    ) STRICT;
  `);
  for (const { id } of db.prepare('SELECT id FROM players').all())
    initializeReadiness(db, String(id));
}
