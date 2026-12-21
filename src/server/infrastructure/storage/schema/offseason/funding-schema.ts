import type { DatabaseSync } from 'node:sqlite';
import { initialFinancialPolicy } from '#data/offseason/financial-policy';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';

export function activateFundingSnapshots(db: DatabaseSync) {
  db.exec(`
    ALTER TABLE club_budgets ADD COLUMN funding_mode TEXT NOT NULL DEFAULT 'automatic'
      CHECK(funding_mode IN ('automatic','manual'));
    ALTER TABLE offseason_offers ADD COLUMN budget_projection TEXT NOT NULL DEFAULT '[]'
      CHECK(json_valid(budget_projection));
    CREATE TABLE club_season_allocations (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      club_season_ordinal INTEGER NOT NULL CHECK(club_season_ordinal>0),
      annual_budget INTEGER NOT NULL CHECK(annual_budget>0),
      source TEXT NOT NULL CHECK(source IN ('automatic','manual')),
      source_city_id TEXT,
      source_city_revision INTEGER,
      source_park_id TEXT,
      source_park_revision INTEGER,
      policy_version TEXT NOT NULL,
      PRIMARY KEY(team_id,club_season_ordinal)
    ) STRICT;
    CREATE TABLE club_budget_adjustments (
      operation_key TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      club_season_ordinal INTEGER NOT NULL CHECK(club_season_ordinal>0),
      action TEXT NOT NULL CHECK(action IN ('manual-override','return-to-automatic')),
      previous_budget INTEGER NOT NULL CHECK(previous_budget>0),
      next_budget INTEGER NOT NULL CHECK(next_budget>0),
      payload TEXT NOT NULL CHECK(json_valid(payload)),
      occurred_at INTEGER NOT NULL
    ) STRICT;
  `);
  const teams = db
    .prepare(
      `SELECT b.team_id,b.annual_budget,t.city_id,c.revision AS city_revision,
        t.park_id,p.revision AS park_revision FROM club_budgets b
       JOIN teams t ON t.id=b.team_id
       LEFT JOIN world_cities c ON c.id=t.city_id
       LEFT JOIN world_parks p ON p.id=t.park_id ORDER BY b.team_id`,
    )
    .all();
  const insert = db.prepare(
    `INSERT INTO club_season_allocations(team_id,club_season_ordinal,annual_budget,source,
      source_city_id,source_city_revision,source_park_id,source_park_revision,policy_version)
     VALUES(?,?,?,'automatic',?,?,?,?,?)`,
  );
  for (const team of teams) {
    insert.run(
      team.team_id,
      signingOrdinal(db, String(team.team_id)),
      team.annual_budget,
      team.city_id,
      team.city_revision,
      team.park_id,
      team.park_revision,
      `legacy-${initialFinancialPolicy.version}`,
    );
  }
}
