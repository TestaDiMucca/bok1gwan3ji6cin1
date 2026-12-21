import type { DatabaseSync } from 'node:sqlite';
import { initializeWorldFinance } from '#server/baseball/offseason/finance/bootstrap';
import { offseasonSnapshotSchema } from './snapshot-schema.ts';

export function activateOffseason(db: DatabaseSync) {
  db.exec(`${offseasonSnapshotSchema}
    ALTER TABLE club_budgets ADD COLUMN closed_reason TEXT;
    CREATE TABLE contract_operations(operation_key TEXT PRIMARY KEY,payload TEXT NOT NULL CHECK(json_valid(payload))) STRICT;
    CREATE TABLE contract_closures(team_id TEXT PRIMARY KEY,reason TEXT NOT NULL,closed_at INTEGER NOT NULL,
      ledger TEXT NOT NULL CHECK(json_valid(ledger))) STRICT;
    CREATE INDEX offers_by_club_status ON offseason_offers(team_id,status,start_club_season_ordinal);
    CREATE INDEX contract_credits_by_season ON contract_season_credits(season_id);
    CREATE INDEX transactions_by_league ON offseason_transactions(league_id,occurred_at,id);
  `);
  initializeWorldFinance(db);
}
