import type { DatabaseSync } from 'node:sqlite';
import { creditSeasonUnits } from './season-units.ts';

/** Immutable local clocks follow participation order, independent of league numbers or mode. */
export function syncClubSeasons(db: DatabaseSync, teamId?: string) {
  // Earlier ledger migrations run before the farm competition column exists.
  const farms = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='farm_settings'").get();
  db.prepare(
    `INSERT OR IGNORE INTO club_season_ordinals(team_id,season_id,ordinal)
    SELECT team_id,season_id,row_number() OVER(PARTITION BY team_id ORDER BY publication)
    FROM (SELECT sc.team_id,sc.season_id,s.rowid AS publication
      FROM season_clubs sc JOIN seasons s ON s.id=sc.season_id JOIN leagues l ON l.id=s.league_id
      WHERE ${farms ? "l.competition_kind='ordinary' AND" : ''} (? IS NULL OR sc.team_id=?))`,
  ).run(teamId ?? null, teamId ?? null);
}

export function signingOrdinal(db: DatabaseSync, teamId: string) {
  syncClubSeasons(db, teamId);
  const latest = db
    .prepare(
      `SELECT o.ordinal,p.champion_team_id AS champion
    FROM club_season_ordinals o LEFT JOIN season_playoffs p ON p.season_id=o.season_id
    WHERE o.team_id=? ORDER BY o.ordinal DESC LIMIT 1`,
    )
    .get(teamId);
  return latest ? Number(latest.ordinal) + Number(latest.champion != null) : 1;
}

export function pendingContractSeasons(db: DatabaseSync): string[] {
  return db
    .prepare(
      `SELECT DISTINCT o.season_id FROM club_season_ordinals o
    JOIN season_playoffs p ON p.season_id=o.season_id AND p.champion_team_id IS NOT NULL
    WHERE EXISTS(SELECT 1 FROM player_contracts c WHERE c.team_id=o.team_id AND c.status IN ('active','renewed')
      AND NOT EXISTS(SELECT 1 FROM trade_contract_segments x WHERE x.prior_contract_id=c.id)
      AND o.ordinal BETWEEN c.start_club_season_ordinal AND c.start_club_season_ordinal+c.seasons-1
      AND NOT EXISTS(SELECT 1 FROM contract_season_credits x WHERE x.contract_id=c.id AND x.club_season_ordinal=o.ordinal))
    OR EXISTS(SELECT 1 FROM released_salary_obligations r JOIN player_contracts c ON c.id=r.contract_id
      WHERE c.team_id=o.team_id AND r.club_season_ordinal=o.ordinal AND r.credited_season_id IS NULL)
    OR EXISTS(SELECT 1 FROM contract_transfer_salary r JOIN player_contracts c ON c.id=r.contract_id
      WHERE c.team_id=o.team_id AND r.club_season_ordinal=o.ordinal AND r.credited_season_id IS NULL)
    ORDER BY o.season_id`,
    )
    .all()
    .map((row) => String(row.season_id));
}

/** The champion and these receipts must commit in the same writer request. */
export function creditCompletedContracts(db: DatabaseSync, seasonId: string) {
  syncClubSeasons(db);
  creditSeasonUnits(db, seasonId);
  db.prepare(
    `UPDATE contract_transfer_salary AS r SET credited_season_id=?
    WHERE credited_season_id IS NULL AND EXISTS(
      SELECT 1 FROM player_contracts c JOIN club_season_ordinals o ON o.team_id=c.team_id
      JOIN season_playoffs p ON p.season_id=o.season_id AND p.champion_team_id IS NOT NULL
      WHERE c.id=r.contract_id AND o.season_id=? AND o.ordinal=r.club_season_ordinal)`,
  ).run(seasonId, seasonId);
  db.prepare(
    `UPDATE released_salary_obligations AS r SET credited_season_id=?
    WHERE credited_season_id IS NULL AND EXISTS(
      SELECT 1 FROM player_contracts c JOIN club_season_ordinals o ON o.team_id=c.team_id
      JOIN season_playoffs p ON p.season_id=o.season_id AND p.champion_team_id IS NOT NULL
      WHERE c.id=r.contract_id AND o.season_id=? AND o.ordinal=r.club_season_ordinal)`,
  ).run(seasonId, seasonId);
}
