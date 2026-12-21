import type { DatabaseSync } from 'node:sqlite';
import { conflict } from '#server/application/management/errors';
import { activeContract, assertAffordable } from './ledger.ts';
import { creditCompletedContracts, signingOrdinal } from './ordinals.ts';
import { receivingSeasonPlan, recordSeasonAlias, transferSeasonUnits } from './season-units.ts';

export interface ContractTransfer {
  readonly playerId: string;
  readonly fromTeamId: string;
  readonly toTeamId: string;
}

/** Supersede only the uncredited part of each guarantee inside the trade transaction. */
export function transferContracts(
  db: DatabaseSync,
  key: string,
  transfers: readonly ContractTransfer[],
  now: number,
) {
  if (!db.isTransaction) throw new Error('Contract transfers require a transaction.');
  for (const team of new Set(transfers.map((move) => move.fromTeamId)))
    for (const row of db
      .prepare(
        `SELECT o.season_id FROM club_season_ordinals o
      JOIN season_playoffs p ON p.season_id=o.season_id AND p.champion_team_id IS NOT NULL
      WHERE o.team_id=?`,
      )
      .all(team))
      creditCompletedContracts(db, String(row.season_id));
  const segments = transfers.map((move) => {
    const contract = activeContract(db, move.playerId);
    if (!contract || contract.teamId !== move.fromTeamId || move.fromTeamId === move.toTeamId)
      conflict('The contract is no longer available for transfer.');
    const credited = Number(
      db
        .prepare('SELECT count(*) AS n FROM contract_season_credits WHERE contract_id=?')
        .get(contract.id)!.n,
    );
    const remaining = contract.seasons - credited;
    if (remaining < 1) conflict('The contract has no remaining guarantee.');
    const current = signingOrdinal(db, move.toTeamId);
    const allocation = receivingSeasonPlan(db, contract.id, move.toTeamId, current);
    return { move, contract, remaining, start: allocation.start, current, allocation };
  });
  for (const { contract } of segments) {
    db.prepare("UPDATE player_contracts SET status='renewed',revision=revision+1 WHERE id=?").run(
      contract.id,
    );
    db.prepare(
      'DELETE FROM contract_transfer_salary WHERE contract_id=? AND credited_season_id IS NULL',
    ).run(contract.id);
  }
  for (const { move, contract, remaining, start, current, allocation } of segments) {
    if (start !== current) assertAffordable(db, move.toTeamId, current, contract.salary, 1);
    assertAffordable(db, move.toTeamId, start, contract.salary, remaining);
    const id = `${key}/contract/${move.playerId}`;
    db.prepare(
      `INSERT INTO player_contracts(id,player_id,team_id,salary,seasons,start_club_season_ordinal,status,policy_version,provenance)
      VALUES(?,?,?,?,?,?,'active',?,'trade-transfer')`,
    ).run(
      id,
      move.playerId,
      move.toTeamId,
      contract.salary,
      remaining,
      start,
      contract.policyVersion,
    );
    transferSeasonUnits(db, contract.id, id, start);
    recordSeasonAlias(db, allocation);
    if (start !== current)
      db.prepare(
        'INSERT INTO contract_transfer_salary(contract_id,club_season_ordinal,salary) VALUES(?,?,?)',
      ).run(id, current, contract.salary);
    db.prepare(
      `INSERT INTO trade_contract_segments(new_contract_id,prior_contract_id,trade_key,from_team_id,to_team_id,occurred_at)
      VALUES(?,?,?,?,?,?)`,
    ).run(id, contract.id, key, move.fromTeamId, move.toTeamId, now);
    db.prepare('UPDATE club_budgets SET revision=revision+1 WHERE team_id IN (?,?)').run(
      move.fromTeamId,
      move.toTeamId,
    );
  }
}
