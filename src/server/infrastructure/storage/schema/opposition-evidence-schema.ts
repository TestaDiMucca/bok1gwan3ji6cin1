import type { DatabaseSync } from 'node:sqlite';

export function oppositionEvidenceSchema(db: DatabaseSync): void {
  db.exec(`CREATE TABLE stats_opposition_evidence (
    game_id TEXT NOT NULL REFERENCES league_game_results(game_id) ON DELETE CASCADE,
    season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL,
    completed_at INTEGER NOT NULL,
    pitches INTEGER NOT NULL,
    shows INTEGER NOT NULL,
    attempts INTEGER NOT NULL,
    contacts INTEGER NOT NULL,
    left_contacts INTEGER NOT NULL,
    right_contacts INTEGER NOT NULL,
    PRIMARY KEY(game_id,player_id)
  ) STRICT;
  CREATE INDEX opposition_evidence_player ON stats_opposition_evidence
    (season_id,player_id,completed_at DESC);`);
}

/** Add runner observations to worlds that already have opposition evidence. */
export function oppositionRunnerEvidenceSchema(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(stats_opposition_evidence)').all();
  if (columns.some(({ name }) => name === 'run_chances')) return;
  db.exec(`ALTER TABLE stats_opposition_evidence ADD COLUMN run_chances INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE stats_opposition_evidence ADD COLUMN run_attempts INTEGER NOT NULL DEFAULT 0;`);
}
