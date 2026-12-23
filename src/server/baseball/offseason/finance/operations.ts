import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '#server/infrastructure/storage/database';
import { associatePlayer } from '#server/baseball/players/memberships';
import { conflict } from '#server/application/management/errors';
import { activeContract, signContract, assertAffordable, type ContractTerms } from './ledger.ts';
import { freezePlayerSnapshot } from '#server/baseball/offseason/snapshots/player';
import { signingOrdinal, creditCompletedContracts } from './ordinals.ts';
import { budgetProjectionForOffer } from './funding.ts';
import { farmRosterPolicy } from '#data/farm-policy';
import { unavailableClubPlayers } from '#server/baseball/discipline/unavailable';

function atomic<T>(db: DatabaseSync, work: () => T): T {
  return db.isTransaction ? work() : inTransaction(db, work);
}

export interface MembershipOperation extends ContractTerms {
  readonly playerId: string;
  readonly teamId: string | null;
  readonly playerRevision: number;
  readonly teamRevision?: number;
  readonly assignmentTeamId?: string | null;
  readonly assignmentTeamRevision?: number;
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
      operation.minimumRosterRepair ?? false,
      operation.assignmentTeamId ?? operation.teamId,
      operation.assignmentTeamRevision,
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
    const assignmentTeamId = validateAssignmentTeam(db, operation);
    const publishAssignment = Boolean(
      assignmentTeamId &&
      db
        .prepare(
          `SELECT 1 FROM teams t JOIN divisions d ON d.id=t.division_id
             JOIN leagues l ON l.id=d.league_id WHERE t.id=? AND l.competition_kind='ordinary'`,
        )
        .get(assignmentTeamId),
    );
    associatePlayer(db, operation.playerId, assignmentTeamId, operation.slot, now, {
      ...operation,
      contractTeamId: operation.teamId,
      ...(publishAssignment && { publicVisible: true }),
    });
    db.prepare('INSERT INTO contract_operations(operation_key,payload) VALUES(?,?)').run(
      operation.operationKey,
      payload,
    );
  });
}

function validateAssignmentTeam(db: DatabaseSync, operation: MembershipOperation) {
  const assigned = operation.assignmentTeamId ?? operation.teamId;
  if (!assigned) return assigned;
  const expectedRevision = operation.assignmentTeamRevision ?? operation.teamRevision;
  if (
    db.prepare('SELECT revision FROM teams WHERE id=?').get(assigned)?.revision !== expectedRevision
  )
    conflict();
  if (assigned === operation.teamId) {
    if (operation.minimumRosterRepair || operation.source === 'roster-repair')
      validateRepairOverflowSlot(db, operation, assigned);
    return assigned;
  }
  if (!operation.teamId) conflict('A farm assignment needs an employer contract.');
  if (
    !db
      .prepare(
        `SELECT 1 FROM club_farm_links WHERE parent_team_id=? AND farm_team_id=?
         AND kind='automatic' AND active=1`,
      )
      .get(operation.teamId, assigned)
  )
    conflict('The assigned farm is no longer active.');
  validateFarmSlot(db, operation, assigned);
  if (
    db
      .prepare(
        `SELECT 1 FROM scheduled_games g JOIN league_game_runs r ON r.game_id=g.id
         WHERE r.status='live' AND (g.home_team_id IN (?,?) OR g.away_team_id IN (?,?)) LIMIT 1`,
      )
      .get(operation.teamId, assigned, operation.teamId, assigned)
  )
    conflict('Finish the current games before assigning a contracted player to a farm.');
  return assigned;
}

function validateFarmSlot(db: DatabaseSync, operation: MembershipOperation, teamId: string) {
  const role = db.prepare('SELECT role FROM players WHERE id=?').get(operation.playerId)?.role;
  if (role !== 'batter' && role !== 'pitcher') conflict('Choose a valid farm roster slot.');
  const slot = operation.slot ?? 0;
  if (!Number.isSafeInteger(slot) || slot < 1) conflict('Choose a valid farm roster slot.');
  if (slot > farmRosterPolicy.targets[role])
    validateRepairOverflowSlot(db, operation, teamId, role, slot);
  if (
    db
      .prepare(
        `SELECT 1 FROM player_memberships WHERE team_id=? AND role=? AND slot=?
         AND ended_at IS NULL AND player_id<>?`,
      )
      .get(teamId, role, operation.slot ?? 0, operation.playerId)
  )
    conflict('The selected farm roster slot is already occupied.');
}

function validateRepairOverflowSlot(
  db: DatabaseSync,
  operation: MembershipOperation,
  teamId: string,
  role?: 'batter' | 'pitcher',
  slot = operation.slot ?? 0,
) {
  const playerRole =
    role ?? db.prepare('SELECT role FROM players WHERE id=?').get(operation.playerId)?.role;
  if (
    (playerRole !== 'batter' && playerRole !== 'pitcher') ||
    slot <= farmRosterPolicy.targets[playerRole]
  )
    return;
  if (!hasMatchingMedicalReserve(db, operation, teamId, playerRole, slot))
    conflict('Choose a valid roster slot.');
}

function hasMatchingMedicalReserve(
  db: DatabaseSync,
  operation: MembershipOperation,
  teamId: string,
  role: 'batter' | 'pitcher',
  slot: number,
) {
  if (
    !(operation.minimumRosterRepair && operation.source === 'minimum-roster-repair') &&
    operation.source !== 'roster-repair'
  )
    return false;
  const reserve = db
    .prepare(
      `SELECT r.injured_player_id AS injuredPlayerId,x.payload FROM medical_roster_reserves r
       JOIN offseason_repair_receipts x ON x.operation_key=r.operation_key
       WHERE r.player_id=? AND r.team_id=? AND r.role=? AND r.operation_key=?
         AND x.player_id=? AND x.team_id=? AND x.outcome IN ('generated','signed')`,
    )
    .get(operation.playerId, teamId, role, operation.operationKey, operation.playerId, teamId);
  if (!reserve) return false;
  const payload = JSON.parse(String(reserve.payload)) as {
    assignedClub?: unknown;
    injuredPlayerId?: unknown;
    slot?: unknown;
  };
  if (
    payload.assignedClub !== teamId ||
    payload.injuredPlayerId !== reserve.injuredPlayerId ||
    payload.slot !== slot
  )
    return false;
  const injured = db
    .prepare(
      `SELECT 1 FROM player_memberships m JOIN players p ON p.id=m.player_id
       WHERE m.player_id=? AND m.team_id=? AND m.ended_at IS NULL AND p.role=? AND p.retired=0`,
    )
    .get(reserve.injuredPlayerId, teamId, role);
  return Boolean(
    injured && unavailableClubPlayers(db, teamId).some(({ id }) => id === reserve.injuredPlayerId),
  );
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
