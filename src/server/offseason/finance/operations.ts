import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '#server/storage/database';
import { associatePlayer } from '#server/players/memberships';
import { conflict } from '#server/management/errors';
import { activeContract, signContract, assertAffordable, type ContractTerms } from './ledger.ts';
import { freezePlayerSnapshot } from '#server/offseason/snapshots/player';
import { signingOrdinal, creditCompletedContracts } from './ordinals.ts';
import { budgetProjectionForOffer } from './funding.ts';

function atomic<T>(db: DatabaseSync, work: () => T): T {
  return db.isTransaction ? work() : inTransaction(db, work);
}

export interface MembershipOperation extends ContractTerms {
  readonly playerId: string;
  readonly teamId: string | null;
  readonly playerRevision: number;
  readonly teamRevision?: number;
  readonly slot?: number;
}

function replay(db: DatabaseSync, key: string, payload: string) {
  const receipt = db
    .prepare('SELECT payload FROM contract_operations WHERE operation_key=?')
    .get(key);
  if (receipt && receipt.payload !== payload)
    conflict('This operation key was used with different terms.');
  return Boolean(receipt);
}

/** Optimistic guards and the receipt cover finances, membership and workload together. */
export function assignContractPlayer(
  db: DatabaseSync,
  operation: MembershipOperation,
  now: number,
) {
  return atomic(db, () => {
    const payload = JSON.stringify([
      operation.playerId,
      operation.teamId,
      operation.slot,
      operation.salary,
      operation.seasons,
      operation.operationKey,
      operation.source ?? 'commissioner',
      operation.playerRevision,
      operation.teamRevision,
      operation.offerId,
    ]);
    if (replay(db, operation.operationKey, payload)) return;
    if (
      db.prepare('SELECT revision FROM players WHERE id=?').get(operation.playerId)?.revision !==
      operation.playerRevision
    )
      conflict();
    if (
      operation.teamId &&
      db.prepare('SELECT revision FROM teams WHERE id=?').get(operation.teamId)?.revision !==
        operation.teamRevision
    )
      conflict();
    associatePlayer(db, operation.playerId, operation.teamId, operation.slot, now, operation);
    db.prepare('INSERT INTO contract_operations(operation_key,payload) VALUES(?,?)').run(
      operation.operationKey,
      payload,
    );
  });
}

export function renewContract(
  db: DatabaseSync,
  playerId: string,
  terms: ContractTerms,
  now: number,
) {
  return atomic(db, () => {
    const payload = JSON.stringify([
      playerId,
      terms.operationKey,
      terms.salary,
      terms.seasons,
      terms.source ?? 'commissioner',
      terms.offerId,
    ]);
    if (replay(db, terms.operationKey, payload)) return;
    const previous = activeContract(db, playerId);
    if (!previous || db.prepare('SELECT retired FROM players WHERE id=?').get(playerId)?.retired)
      conflict('This player cannot renew.');
    const start = signingOrdinal(db, previous.teamId);
    if (start < previous.startClubSeasonOrdinal + previous.seasons)
      conflict('The current guarantee has not completed.');
    for (const row of db
      .prepare('SELECT season_id FROM club_season_ordinals WHERE team_id=?')
      .all(previous.teamId))
      creditCompletedContracts(db, String(row.season_id));
    if (
      Number(
        db
          .prepare('SELECT count(*) AS n FROM contract_season_credits WHERE contract_id=?')
          .get(previous.id)!.n,
      ) !== previous.seasons
    )
      conflict('The current guarantee has not completed.');
    db.prepare("UPDATE player_contracts SET status='renewed',revision=revision+1 WHERE id=?").run(
      previous.id,
    );
    signContract(db, playerId, previous.teamId, terms, now, true);
    db.prepare('INSERT INTO contract_operations(operation_key,payload) VALUES(?,?)').run(
      terms.operationKey,
      payload,
    );
  });
}

export function withdrawOffer(db: DatabaseSync, offerId: string) {
  return atomic(db, () => {
    const offer = db
      .prepare("SELECT team_id FROM offseason_offers WHERE id=? AND status='live'")
      .get(offerId);
    if (!offer) return;
    db.prepare("UPDATE offseason_offers SET status='withdrawn',revision=revision+1 WHERE id=?").run(
      offerId,
    );
    db.prepare('UPDATE club_budgets SET revision=revision+1 WHERE team_id=?').run(offer.team_id);
  });
}

/** A live offer reserves every bucket; revisions prevent two callers spending one balance. */
export function reserveOffer(
  db: DatabaseSync,
  playerId: string,
  teamId: string,
  terms: ContractTerms,
  budgetRevision: number,
) {
  return atomic(db, () => {
    const payload = JSON.stringify([
      playerId,
      teamId,
      terms.operationKey,
      terms.salary,
      terms.seasons,
      terms.source ?? 'commissioner',
      budgetRevision,
    ]);
    if (replay(db, terms.operationKey, payload)) return;
    const player = db.prepare('SELECT retired FROM players WHERE id=?').get(playerId);
    if (!player || player.retired) conflict('This player cannot receive an offer.');
    const start = signingOrdinal(db, teamId);
    const projection = budgetProjectionForOffer(db, teamId, start, terms.seasons);
    assertAffordable(db, teamId, start, terms.salary, terms.seasons, playerId, projection);
    const result = db
      .prepare('UPDATE club_budgets SET revision=revision+1 WHERE team_id=? AND revision=?')
      .run(teamId, budgetRevision);
    if (result.changes !== 1) conflict();
    freezePlayerSnapshot(db, terms.operationKey, playerId, teamId);
    db.prepare(
      `INSERT INTO offseason_offers(id,operation_key,player_id,team_id,salary,seasons,
        start_club_season_ordinal,status,budget_projection)
      VALUES(?,?,?,?,?,?,?,'live',?)`,
    ).run(
      terms.operationKey,
      terms.operationKey,
      playerId,
      teamId,
      terms.salary,
      terms.seasons,
      start,
      JSON.stringify(projection),
    );
    db.prepare('INSERT INTO contract_operations(operation_key,payload) VALUES(?,?)').run(
      terms.operationKey,
      payload,
    );
  });
}
