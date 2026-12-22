import { readSnapshot } from '#server/infrastructure/storage/database';
import type { DatabaseSync } from 'node:sqlite';
import { associatePlayer } from '#server/baseball/players/memberships';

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
  const budget = db.prepare('SELECT closed_reason FROM club_budgets WHERE team_id=?').get(teamId);
  if (!budget) return;
  const existing = db.prepare('SELECT ledger FROM contract_closures WHERE team_id=?').get(teamId);
  if (!deleting && budget.closed_reason && existing) return;
  const roster = db
    .prepare('SELECT player_id FROM player_memberships WHERE team_id=? AND ended_at IS NULL')
    .all(teamId);
  for (const row of roster) associatePlayer(db, String(row.player_id), null, undefined, now);
  db.prepare(
    "UPDATE offseason_offers SET status='withdrawn',revision=revision+1 WHERE team_id=? AND status='live'",
  ).run(teamId);
  if (!budget.closed_reason)
    db.prepare('UPDATE club_budgets SET closed_reason=?,revision=revision+1 WHERE team_id=?').run(
      reason,
      teamId,
    );
  const liveSource = JSON.stringify({ source: 'live' });
  if (!existing) {
    db.prepare(
      'INSERT INTO contract_closures(team_id,reason,closed_at,ledger) VALUES(?,?,?,?)',
    ).run(teamId, reason, now, deleting ? JSON.stringify(readClubLedger(db, teamId)) : liveSource);
  } else if (deleting) {
    const previous = JSON.parse(String(existing.ledger)) as { source?: string };
    const ledger = readClubLedger(db, teamId);
    db.prepare('UPDATE contract_closures SET ledger=? WHERE team_id=?').run(
      JSON.stringify(
        previous.source === 'live' ? ledger : { source: 'deleted', previous, final: ledger },
      ),
      teamId,
    );
  }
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

/** Read the authoritative finance rows before deletion or for a retained club. */
function readClubLedger(db: DatabaseSync, teamId: string) {
  return {
    budget: db
      .prepare(
        'SELECT team_id,annual_budget,policy_version,revision,migration_exception,funding_mode,closed_reason FROM club_budgets WHERE team_id=?',
      )
      .get(teamId),
    allocations: db
      .prepare(
        'SELECT team_id,club_season_ordinal,annual_budget,source,source_city_id,source_city_revision,source_park_id,source_park_revision,policy_version FROM club_season_allocations WHERE team_id=? ORDER BY club_season_ordinal',
      )
      .all(teamId),
    budgetAdjustments: db
      .prepare(
        'SELECT operation_key,team_id,club_season_ordinal,action,previous_budget,next_budget,payload,occurred_at FROM club_budget_adjustments WHERE team_id=? ORDER BY occurred_at,operation_key',
      )
      .all(teamId),
    contracts: db
      .prepare(
        'SELECT id,player_id,team_id,salary,seasons,start_club_season_ordinal,status,policy_version,provenance,revision FROM player_contracts WHERE team_id=? ORDER BY id',
      )
      .all(teamId),
    obligations: db
      .prepare(
        'SELECT r.* FROM released_salary_obligations r JOIN player_contracts c ON c.id=r.contract_id WHERE c.team_id=? ORDER BY r.contract_id,r.club_season_ordinal',
      )
      .all(teamId),
    credits: db
      .prepare(
        'SELECT r.* FROM contract_season_credits r JOIN player_contracts c ON c.id=r.contract_id WHERE c.team_id=? ORDER BY r.contract_id,r.club_season_ordinal',
      )
      .all(teamId),
    contractUnits: db
      .prepare(
        `SELECT r.* FROM contract_season_units r JOIN player_contracts c ON c.id=r.contract_id
        WHERE c.team_id=? ORDER BY r.contract_id,r.club_season_ordinal`,
      )
      .all(teamId),
    unitCredits: db
      .prepare(
        `SELECT r.* FROM contract_unit_credits r JOIN player_contracts c ON c.id=r.contract_id
        WHERE c.team_id=? ORDER BY r.root_contract_id,r.unit_index`,
      )
      .all(teamId),
    creditAliases: db
      .prepare(
        `SELECT a.* FROM contract_credit_aliases a JOIN contract_unit_credits r
          ON r.root_contract_id=a.root_contract_id AND r.unit_index=a.unit_index
        JOIN player_contracts c ON c.id=r.contract_id WHERE c.team_id=?
        ORDER BY a.root_contract_id,a.unit_index,a.season_id`,
      )
      .all(teamId),
    transferSalary: db
      .prepare(
        'SELECT r.* FROM contract_transfer_salary r JOIN player_contracts c ON c.id=r.contract_id WHERE c.team_id=? ORDER BY r.contract_id,r.club_season_ordinal',
      )
      .all(teamId),
    transactions: db
      .prepare(
        'SELECT id,operation_key,league_id,player_id,team_id,contract_id,kind,source,occurred_at FROM offseason_transactions WHERE team_id=? ORDER BY occurred_at,id',
      )
      .all(teamId),
    offers: db.prepare('SELECT * FROM offseason_offers WHERE team_id=? ORDER BY id').all(teamId),
  };
}

export function readClubClosureAudit(db: DatabaseSync, teamId: string) {
  return readSnapshot(db, () => clubClosureAudit(db, teamId));
}

function clubClosureAudit(db: DatabaseSync, teamId: string) {
  const closure = db.prepare('SELECT * FROM contract_closures WHERE team_id=?').get(teamId);
  if (!closure) return undefined;
  const ledger = JSON.parse(String(closure.ledger)) as { source?: string };
  return {
    teamId,
    reason: String(closure.reason),
    closedAt: Number(closure.closed_at),
    ledger: ledger.source === 'live' ? readClubLedger(db, teamId) : ledger,
  };
}

export function resetContractCredits(
  db: DatabaseSync,
  seasonIds: readonly string[],
  scoped = false,
) {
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
  if (!scoped) db.exec('DELETE FROM offseason_player_snapshots; DELETE FROM player_workload_carry');
  else {
    const ids = JSON.stringify(seasonIds);
    const clubs =
      'SELECT team_id FROM season_clubs WHERE season_id IN (SELECT value FROM json_each(?))';
    db.prepare(`DELETE FROM offseason_player_snapshots WHERE team_id IN (${clubs})`).run(ids);
    db.prepare(`DELETE FROM player_workload_carry WHERE club_id IN (${clubs})`).run(ids);
  }
}
