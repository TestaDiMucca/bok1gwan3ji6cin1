import type { DatabaseSync } from 'node:sqlite';
import { associatePlayer } from '#server/players/memberships';

export function closeExcludedClubFinance(
  db: DatabaseSync,
  leagueId: string,
  seasonId: string,
  now: number,
) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='contract_closures'").get()) return;
  const excluded = db
    .prepare(
      `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
    JOIN club_budgets b ON b.team_id=t.id WHERE d.league_id=? AND b.closed_reason IS NULL
      AND NOT EXISTS(SELECT 1 FROM season_clubs sc WHERE sc.team_id=t.id AND sc.season_id=?)`,
    )
    .all(leagueId, seasonId);
  for (const { id } of excluded)
    closeClubFinance(db, String(id), 'removed-from-published-league', now);
}

/** Retain a reasoned audit even when an unpublished club is physically removed. */
export function closeClubFinance(
  db: DatabaseSync,
  teamId: string,
  reason: string,
  now: number,
  deleting = false,
) {
  if (!db.prepare('SELECT 1 FROM club_budgets WHERE team_id=?').get(teamId)) return;
  const roster = db
    .prepare('SELECT player_id FROM player_memberships WHERE team_id=? AND ended_at IS NULL')
    .all(teamId);
  for (const row of roster) associatePlayer(db, String(row.player_id), null, undefined, now);
  const ledger = {
    budget: db.prepare('SELECT * FROM club_budgets WHERE team_id=?').get(teamId),
    allocations: db
      .prepare('SELECT * FROM club_season_allocations WHERE team_id=? ORDER BY club_season_ordinal')
      .all(teamId),
    budgetAdjustments: db
      .prepare(
        'SELECT * FROM club_budget_adjustments WHERE team_id=? ORDER BY occurred_at,operation_key',
      )
      .all(teamId),
    contracts: db.prepare('SELECT * FROM player_contracts WHERE team_id=?').all(teamId),
    obligations: db
      .prepare(
        'SELECT r.* FROM released_salary_obligations r JOIN player_contracts c ON c.id=r.contract_id WHERE c.team_id=?',
      )
      .all(teamId),
    transactions: db.prepare('SELECT * FROM offseason_transactions WHERE team_id=?').all(teamId),
  };
  db.prepare(
    'INSERT INTO contract_closures(team_id,reason,closed_at,ledger) VALUES(?,?,?,?) ON CONFLICT(team_id) DO NOTHING',
  ).run(teamId, reason, now, JSON.stringify(ledger));
  db.prepare(
    "UPDATE offseason_offers SET status='withdrawn',revision=revision+1 WHERE team_id=? AND status='live'",
  ).run(teamId);
  db.prepare('UPDATE club_budgets SET closed_reason=?,revision=revision+1 WHERE team_id=?').run(
    reason,
    teamId,
  );
  if (!deleting) return;
  for (const table of [
    'offseason_transactions',
    'offseason_offers',
    'offseason_valuations',
    'player_contracts',
    'club_season_ordinals',
    'club_season_allocations',
    'club_budget_adjustments',
    'club_budgets',
  ])
    db.prepare(`DELETE FROM ${table} WHERE team_id=?`).run(teamId);
}

export function resetContractCredits(db: DatabaseSync, seasonIds: readonly string[]) {
  for (const id of seasonIds) {
    // A transferred segment has already allocated its remaining units. Keep its
    // committed credits so a reset cannot recreate guarantees on another club.
    for (const table of ['contract_season_credits', 'contract_unit_credits'])
      db.prepare(
        `DELETE FROM ${table} WHERE season_id=? AND NOT EXISTS(
        SELECT 1 FROM trade_contract_segments t WHERE t.prior_contract_id=${table}.contract_id)`,
      ).run(id);
    db.prepare(
      `UPDATE contract_transfer_salary SET credited_season_id=NULL WHERE credited_season_id=?
       AND NOT EXISTS(SELECT 1 FROM trade_contract_segments t WHERE t.prior_contract_id=contract_transfer_salary.contract_id)`,
    ).run(id);
    db.prepare(
      'UPDATE released_salary_obligations SET credited_season_id=NULL WHERE credited_season_id=?',
    ).run(id);
  }
  db.exec('DELETE FROM offseason_player_snapshots; DELETE FROM player_workload_carry');
}
