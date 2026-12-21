import { callupHeadline } from '#server/world/news/roster-headlines';
import type { FarmAssignmentReason, FarmMoveInput } from '#models/farms';
import type { DatabaseSync } from 'node:sqlite';
import { conflict, missing } from '#server/application/management/errors';
import { inTransaction } from '#server/infrastructure/storage/database';
import { rebasePlayerInjuries } from '#server/baseball/players/injury-membership';
import { rebasePlayerWorkload } from '#server/baseball/league/workload/history/player-history';
import { recordTemporaryEvent } from '#server/world/temporary-events/repository';
import {
  farmOrganizationRoot,
  sharesFarmOrganization,
} from '#server/baseball/farms/affiliations/policy';
import { clubRosterGames } from '#server/baseball/league/game/roster-clock';
import { farmRosterPolicy } from '#data/farm-policy';
import {
  deactivateMedicalReserve,
  medicalReserveCount,
} from '#server/baseball/players/medical-reserves';
import { farmRosterMoveProblem } from './legality.ts';
import { hasFrozenRoster } from '#server/baseball/league/game/roster-lock';
import { applyCallupForm } from './manager-form.ts';
import { assertPlayerEligible } from '#server/baseball/players/ecosystems';

interface Move {
  readonly playerId: string;
  readonly fromTeamId: string;
  readonly toTeamId: string;
  readonly slot: number;
  readonly expectedPlayerRevision: number;
  readonly expectedFromTeamRevision: number;
  readonly expectedToTeamRevision: number;
  readonly reason: FarmAssignmentReason;
}

const inOrg = `SELECT parent_team_id AS parentTeamId,farm_team_id AS farmTeamId,
  kind,active FROM club_farm_links`;

export function assignFarmPlayer(db: DatabaseSync, input: FarmMoveInput, now = Date.now()) {
  const { operationKey, ...move } = input;
  if (!operationKey.trim()) conflict('A move operation key is required.');
  return applyMoves(db, operationKey, [move], now);
}

export function swapFarmPlayers(
  db: DatabaseSync,
  operationKey: string,
  first: Move,
  second: Move,
  now = Date.now(),
) {
  if (!operationKey.trim() || first.playerId === second.playerId)
    conflict('Choose two different players and a move operation key.');
  if (first.fromTeamId !== second.toTeamId || first.toTeamId !== second.fromTeamId)
    conflict('A farm swap must exchange players between the same two clubs.');
  return applyMoves(db, operationKey, [first, second], now);
}

function applyMoves(db: DatabaseSync, operationKey: string, moves: readonly Move[], now: number) {
  const work = () => {
    if (moves.some((move) => move.fromTeamId === move.toTeamId))
      conflict('Choose a different destination club.');
    if (hasMoveReceipt(db, operationKey, moves)) return;
    const links = farmLinks(db);
    validateMoves(db, moves, links, now);
    recordMoves(db, operationKey, moves, now, links);
  };
  return db.isTransaction ? work() : inTransaction(db, work);
}

function hasMoveReceipt(db: DatabaseSync, operationKey: string, moves: readonly Move[]) {
  const prior = db
    .prepare(
      'SELECT player_id AS playerId,payload FROM farm_move_receipts WHERE operation_key=? ORDER BY player_id',
    )
    .all(operationKey);
  if (!prior.length) return false;
  const expected = [...moves]
    .map((move) => ({ playerId: move.playerId, payload: JSON.stringify(move) }))
    .sort((a, b) => a.playerId.localeCompare(b.playerId));
  if (
    prior.length !== expected.length ||
    prior.some(
      (row, index) =>
        row.playerId !== expected[index].playerId || row.payload !== expected[index].payload,
    )
  )
    conflict('This move key was already used for a different assignment.');
  return true;
}

function farmLinks(db: DatabaseSync) {
  return db
    .prepare(inOrg)
    .all()
    .map((row) => ({
      parentTeamId: String(row.parentTeamId),
      farmTeamId: String(row.farmTeamId),
      kind: row.kind as 'automatic' | 'explicit',
      active: Boolean(row.active),
    }));
}

function validateMoves(
  db: DatabaseSync,
  moves: readonly Move[],
  links: ReturnType<typeof farmLinks>,
  now: number,
) {
  const teamIds = [...new Set(moves.flatMap(({ fromTeamId, toTeamId }) => [fromTeamId, toTeamId]))];
  for (const move of moves) validateMove(db, move, links);
  if (hasFrozenRoster(db, teamIds))
    conflict('Finish frozen games before changing player assignments.');
  validateResultingCounts(db, moves);
  if (hasOccupiedDestination(db, moves)) conflict('The selected roster slot is already occupied.');
  const problem = farmRosterMoveProblem(db, moves, now);
  if (problem) conflict(problem);
}

function validateMove(db: DatabaseSync, move: Move, links: ReturnType<typeof farmLinks>) {
  assertPlayerEligible(db, move.playerId, move.toTeamId);
  if (!sharesFarmOrganization(move.fromTeamId, move.toTeamId, links))
    conflict('Players can move only within their farm organization.');
  if (
    links.some(
      (link) => link.farmTeamId === move.toTeamId && link.kind === 'automatic' && !link.active,
    )
  )
    conflict('An inactive reserve farm cannot receive new assignments.');
  const player = db
    .prepare('SELECT role,retired,revision FROM players WHERE id=?')
    .get(move.playerId);
  if (!player) missing('Player not found.');
  if (player.retired) conflict('A retired player cannot change clubs.');
  const role = player.role as 'batter' | 'pitcher';
  if (
    !Number.isSafeInteger(move.slot) ||
    move.slot < 1 ||
    (move.slot > farmRosterPolicy.targets[role] &&
      !db
        .prepare('SELECT 1 FROM medical_roster_reserves WHERE player_id=? AND team_id=? AND role=?')
        .get(move.playerId, move.toTeamId, role))
  )
    conflict('Choose a valid roster slot.');
  if (Number(player.revision) !== move.expectedPlayerRevision) conflict();
  const membership = db
    .prepare(
      'SELECT team_id AS teamId FROM player_memberships WHERE player_id=? AND ended_at IS NULL',
    )
    .get(move.playerId);
  if (!membership || membership.teamId !== move.fromTeamId)
    conflict('The player is no longer assigned to the source club.');
  const employer = db
    .prepare("SELECT team_id AS teamId FROM player_contracts WHERE player_id=? AND status='active'")
    .get(move.playerId);
  if (!employer || !sharesFarmOrganization(String(employer.teamId), move.toTeamId, links))
    conflict('The destination is outside the player’s contract organization.');
  const fromRevision = db.prepare('SELECT revision FROM teams WHERE id=?').get(move.fromTeamId);
  const toRevision = db.prepare('SELECT revision FROM teams WHERE id=?').get(move.toTeamId);
  if (!fromRevision || !toRevision) missing('Club not found.');
  if (
    Number(fromRevision.revision) !== move.expectedFromTeamRevision ||
    Number(toRevision.revision) !== move.expectedToTeamRevision
  )
    conflict();
}

function hasOccupiedDestination(db: DatabaseSync, moves: readonly Move[]) {
  const movingPlayers = moves.map(({ playerId }) => playerId);
  return moves.some((move) => {
    const player = db.prepare('SELECT role FROM players WHERE id=?').get(move.playerId);
    if (!player) missing('Player not found.');
    const clauses = movingPlayers.map(() => '?').join(',');
    return Boolean(
      db
        .prepare(
          `SELECT 1 FROM player_memberships WHERE team_id=? AND role=? AND slot=?
           AND ended_at IS NULL AND player_id NOT IN (${clauses}) LIMIT 1`,
        )
        .get(move.toTeamId, String(player.role), move.slot, ...movingPlayers),
    );
  });
}

function recordMoves(
  db: DatabaseSync,
  operationKey: string,
  moves: readonly Move[],
  now: number,
  links: ReturnType<typeof farmLinks>,
) {
  for (const move of moves) {
    const reserve = db
      .prepare('SELECT team_id AS teamId FROM medical_roster_reserves WHERE player_id=?')
      .get(move.playerId);
    if (reserve?.teamId === move.fromTeamId) deactivateMedicalReserve(db, move.playerId);
  }
  for (const move of moves) {
    rebasePlayerWorkload(db, move.playerId, move.toTeamId);
    rebasePlayerInjuries(db, move.playerId, move.toTeamId);
  }
  for (const move of moves)
    db.prepare(
      'UPDATE player_memberships SET ended_at=? WHERE player_id=? AND ended_at IS NULL',
    ).run(now, move.playerId);
  for (const move of moves) {
    const root = farmOrganizationRoot(move.fromTeamId, links)!;
    recordMove(db, operationKey, move, now, clubRosterGames(db, root));
  }
}

function recordMove(
  db: DatabaseSync,
  operationKey: string,
  move: Move,
  now: number,
  games: number,
) {
  const player = db.prepare('SELECT role FROM players WHERE id=?').get(move.playerId);
  if (!player) missing('Player not found.');
  const role = String(player.role);
  applyCallupForm(db, operationKey, move.playerId, move.fromTeamId, move.toTeamId);
  db.prepare(
    `INSERT INTO player_memberships(player_id,team_id,role,slot,started_at) VALUES(?,?,?,?,?)`,
  ).run(move.playerId, move.toTeamId, role, move.slot, now);
  db.prepare(
    `UPDATE players SET revision=revision+1,public_known=CASE WHEN (
       SELECT l.competition_kind FROM teams t JOIN divisions d ON d.id=t.division_id
       JOIN leagues l ON l.id=d.league_id WHERE t.id=?
     )='ordinary' THEN 1 ELSE public_known END WHERE id=?`,
  ).run(move.toTeamId, move.playerId);
  db.prepare('UPDATE teams SET revision=revision+1 WHERE id IN (?,?)').run(
    move.fromTeamId,
    move.toTeamId,
  );
  if (move.reason === 'callup' || move.reason === 'repair')
    callupHeadline(db, operationKey, move.toTeamId, move.playerId, now);
  recordTemporaryEvent(
    db,
    {
      ownerType: 'team',
      ownerId: move.toTeamId,
      subjectType: 'player',
      subjectId: move.playerId,
      eventType: 'farm-assignment',
      metadata: { fromTeamId: move.fromTeamId, reason: move.reason },
    },
    now,
  );
  db.prepare(
    `INSERT INTO farm_move_receipts(operation_key,player_id,from_team_id,to_team_id,slot,reason,completed_at,payload,organization_game_count,source_season_id)
     VALUES(?,?,?,?,?,?,?,?,?,CASE WHEN ?='demotion' THEN (
       SELECT s.id FROM teams t JOIN divisions d ON d.id=t.division_id
       JOIN leagues l ON l.id=d.league_id JOIN seasons s ON s.league_id=l.id
       JOIN club_farm_links f ON f.parent_team_id=t.id AND f.farm_team_id=?
       WHERE t.id=? AND l.competition_kind='ordinary' AND s.schedule_published=1
         AND NOT EXISTS(SELECT 1 FROM season_playoffs p WHERE p.season_id=s.id AND p.champion_team_id IS NOT NULL)
       ORDER BY s.number DESC LIMIT 1
     ) END)`,
  ).run(
    operationKey,
    move.playerId,
    move.fromTeamId,
    move.toTeamId,
    move.slot,
    move.reason,
    now,
    JSON.stringify(move),
    games,
    move.reason,
    move.toTeamId,
    move.fromTeamId,
  );
}

function validateResultingCounts(db: DatabaseSync, moves: readonly Move[]) {
  const delta = new Map<string, { batter: number; pitcher: number }>();
  for (const move of moves) {
    const role = db.prepare('SELECT role FROM players WHERE id=?').get(move.playerId)?.role;
    const count = (teamId: string) => {
      const current = delta.get(teamId) ?? { batter: 0, pitcher: 0 };
      delta.set(teamId, current);
      return current;
    };
    count(move.fromTeamId)[role as 'batter' | 'pitcher'] -= 1;
    count(move.toTeamId)[role as 'batter' | 'pitcher'] += 1;
  }
  const targets = farmRosterPolicy.targets;
  for (const [teamId, change] of delta) {
    const current = db
      .prepare(
        `SELECT p.role,count(*) AS count FROM player_memberships m JOIN players p ON p.id=m.player_id
         WHERE m.team_id=? AND m.ended_at IS NULL AND p.retired=0 GROUP BY p.role`,
      )
      .all(teamId);
    const counts = new Map(current.map((row) => [String(row.role), Number(row.count)]));
    for (const role of ['batter', 'pitcher'] as const) {
      const next = (counts.get(role) ?? 0) + change[role];
      const incomingReserves = moves.filter(
        (move) =>
          move.toTeamId === teamId &&
          db.prepare('SELECT role FROM players WHERE id=?').get(move.playerId)?.role === role &&
          db
            .prepare(
              'SELECT 1 FROM medical_roster_reserves WHERE player_id=? AND team_id=? AND role=?',
            )
            .get(move.playerId, teamId, role),
      ).length;
      if (
        next < 0 ||
        next > targets[role] + medicalReserveCount(db, teamId, role) + incomingReserves
      )
        conflict('The move would exceed a club’s legal roster depth.');
    }
  }
}
