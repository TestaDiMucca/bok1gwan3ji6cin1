import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { conflict } from '#server/application/management/errors';
import { assignContractedPlayer } from '#server/baseball/players/memberships';
import { assertPlayerEligible } from '#server/baseball/players/ecosystems';
import {
  transferContracts,
  type ContractTransfer,
} from '#server/baseball/offseason/finance/trade-transfer';
import { releaseContract } from '#server/baseball/offseason/finance/ledger';
import { farmOrganizationRoot } from '#server/baseball/farms/affiliations/policy';
import type { FarmLink } from '#models/farms';
import { tradeHeadline } from '#server/world/news/roster-headlines';
import { tradePolicy } from '#data/offseason/trade-policy';
import { planRoster, rosterBusy, type RosterPerson } from './roster-pressure.ts';
import { regularTradeWindow } from './season-window.ts';

export interface TradeClub {
  kind?: 'midseason';
  teamId: string;
  seasonId: string;
  revision: number;
  budgetRevision: number;
  windowRevision: number;
  organizationRevision: string;
}
export interface TradeProposal {
  key: string;
  a: TradeClub;
  b: TradeClub;
  fromA: readonly string[];
  fromB: readonly string[];
  playerRevisions: Readonly<Record<string, number>>;
  evidence: { policy: string; gainA: number; gainB: number; [key: string]: unknown };
}

export function tradeClub(
  db: DatabaseSync,
  teamId: string,
  seasonId: string,
  kind?: 'midseason',
): TradeClub | undefined {
  const regular = kind ? regularTradeWindow(db, teamId, seasonId) : undefined;
  if (kind && !regular) return undefined;
  const row = db
    .prepare(
      `SELECT t.revision,b.revision AS budget,w.revision AS window FROM teams t
    JOIN club_budgets b ON b.team_id=t.id JOIN season_clubs c ON c.team_id=t.id AND c.season_id=?
    LEFT JOIN offseason_windows w ON w.season_id=c.season_id WHERE t.id=?`,
    )
    .get(seasonId, teamId);
  return row && (kind || row.window != null)
    ? {
        ...(kind ? { kind } : {}),
        teamId,
        seasonId,
        revision: Number(row.revision),
        budgetRevision: Number(row.budget),
        windowRevision: regular ? regular.completed : Number(row.window),
        organizationRevision: organizationRevision(db, teamId),
      }
    : undefined;
}

function organizationRevision(db: DatabaseSync, teamId: string) {
  const links = db
    .prepare(
      `SELECT f.farm_team_id,f.kind,f.active,t.revision FROM club_farm_links f
    JOIN teams t ON t.id=f.farm_team_id WHERE f.parent_team_id=? ORDER BY f.farm_team_id`,
    )
    .all(teamId);
  const players = db
    .prepare(
      `SELECT p.id,p.revision,r.revision AS readiness_revision,c.id AS contract,c.revision AS contract_revision,m.team_id,m.slot,
    (SELECT group_concat(i.id||'/'||i.after_completed||'/'||i.games_out,';') FROM player_injuries i WHERE i.player_id=p.id) AS injuries
    FROM player_contracts c JOIN players p ON p.id=c.player_id
    LEFT JOIN player_readiness r ON r.player_id=p.id
    LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE c.team_id=? AND c.status='active' ORDER BY p.id`,
    )
    .all(teamId);
  const policies = [
    db.prepare('SELECT revision FROM club_market_policies WHERE team_id=?').get(teamId),
    db.prepare('SELECT revision FROM club_front_office_policies WHERE team_id=?').get(teamId),
  ];
  return createHash('sha256')
    .update(JSON.stringify([links, players, policies]))
    .digest('hex');
}

function validateClub(db: DatabaseSync, club: TradeClub, now: number) {
  const current = tradeClub(db, club.teamId, club.seasonId, club.kind);
  if (club.kind === 'midseason') {
    const window = regularTradeWindow(db, club.teamId, club.seasonId);
    if (!current || JSON.stringify(current) !== JSON.stringify(club) || !window)
      conflict('The trade window or club has changed.');
    return window.classification;
  }
  const window = db
    .prepare(
      `SELECT w.phase,w.round,w.paused,w.force_round,w.next_due,s.classification,
    l.competition_kind,l.archived,s.schedule_published,
    EXISTS(SELECT 1 FROM seasons n WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1) AS superseded
    FROM offseason_windows w JOIN seasons s ON s.id=w.season_id
    JOIN leagues l ON l.id=s.league_id WHERE w.season_id=?`,
    )
    .get(club.seasonId);
  if (
    !current ||
    JSON.stringify(current) !== JSON.stringify(club) ||
    !window ||
    window.archived ||
    !window.schedule_published ||
    window.superseded ||
    window.competition_kind !== 'ordinary' ||
    window.phase !== 'market' ||
    window.round !== 0 ||
    (!window.force_round &&
      (window.paused || window.next_due == null || Number(window.next_due) > now))
  )
    conflict('The trade window or club has changed.');
  return String(window.classification);
}

export function tradeRoot(db: DatabaseSync, team: string) {
  return tradeRoots(db, [team]).get(team)!;
}

export function tradeRoots(db: DatabaseSync, teams: readonly string[]) {
  const links = db
    .prepare('SELECT parent_team_id,farm_team_id,kind,active FROM club_farm_links')
    .all()
    .map((r) => ({
      parentTeamId: String(r.parent_team_id),
      farmTeamId: String(r.farm_team_id),
      kind: r.kind as FarmLink['kind'],
      active: Boolean(r.active),
    }));
  return new Map(teams.map((team) => [team, farmOrganizationRoot(team, links)]));
}

function person(db: DatabaseSync, id: string, employer: string, revision: number): RosterPerson {
  const row = db
    .prepare(
      `SELECT p.role,p.player,p.revision,m.team_id,m.slot FROM players p
    JOIN player_contracts c ON c.player_id=p.id AND c.status='active'
    JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    WHERE p.id=? AND p.retired=0 AND c.team_id=? AND NOT EXISTS(
      SELECT 1 FROM player_designations d WHERE d.player_id=p.id AND d.resolved_at IS NULL)`,
    )
    .get(id, employer);
  if (!row || row.revision !== revision) conflict('A trade player has changed.');
  const assignment = String(row.team_id);
  if (assignment !== employer && tradeRoot(db, assignment) !== tradeRoot(db, employer))
    conflict('The player is assigned outside the employer organization.');
  return {
    id,
    role: row.role as RosterPerson['role'],
    teamId: assignment,
    slot: Number(row.slot),
    profile: JSON.parse(String(row.player)),
  };
}

/** All legs, guarantees, assignments and public receipts commit together. */
export function settleTrade(db: DatabaseSync, proposal: TradeProposal, now: number) {
  if (!db.isTransaction) throw new Error('Trade settlement requires a transaction.');
  const payload = JSON.stringify(proposal);
  const prior = db.prepare('SELECT payload FROM club_trades WHERE id=?').get(proposal.key);
  if (prior) {
    if (prior.payload !== payload) conflict('This trade key was used for a different proposal.');
    return false;
  }
  const { a, b, fromA, fromB } = proposal;
  for (const playerId of fromA) assertPlayerEligible(db, playerId, b.teamId);
  for (const playerId of fromB) assertPlayerEligible(db, playerId, a.teamId);
  if (!validTradeParties(db, proposal))
    conflict('Choose two separate organizations and valid players.');
  if (validateClub(db, a, now) !== validateClub(db, b, now))
    conflict('Clubs must share a league class.');
  const peopleA = fromA.map((id) => person(db, id, a.teamId, proposal.playerRevisions[id]));
  const peopleB = fromB.map((id) => person(db, id, b.teamId, proposal.playerRevisions[id]));
  if (
    rosterBusy(db, [
      a.teamId,
      b.teamId,
      ...peopleA.map((p) => p.teamId),
      ...peopleB.map((p) => p.teamId),
    ])
  )
    conflict('Finish frozen games before trading players.');
  const planA = planRoster(db, a.teamId, fromA, peopleB, now);
  const planB = planRoster(db, b.teamId, fromB, peopleA, now);
  if (!planA || !planB) conflict('The trade has no legal roster plan.');
  const net = tradeNet(proposal, planA, planB);
  applyTrade(db, proposal, now, payload, [...planA, ...planB], net);
  return true;
}

function validTradeParties(db: DatabaseSync, { key, a, b, fromA, fromB }: TradeProposal) {
  const ids = [...fromA, ...fromB];
  const rootA = tradeRoot(db, a.teamId),
    rootB = tradeRoot(db, b.teamId);
  return Boolean(
    key &&
    a.kind === b.kind &&
    fromA.length &&
    fromB.length &&
    fromA.length <= 2 &&
    fromB.length <= 2 &&
    new Set(ids).size === ids.length &&
    a.teamId !== b.teamId &&
    rootA &&
    rootB &&
    rootA !== rootB,
  );
}

function tradeNet(
  proposal: TradeProposal,
  planA: NonNullable<ReturnType<typeof planRoster>>,
  planB: NonNullable<ReturnType<typeof planRoster>>,
) {
  const ids = [...proposal.fromA, ...proposal.fromB];
  const costs = [rosterCost(planA, ids), rosterCost(planB, ids)];
  const net = {
    gainA: proposal.evidence.gainA - costs[0],
    gainB: proposal.evidence.gainB - costs[1],
  };
  if (
    proposal.evidence.policy !== tradePolicy.version ||
    !Number.isFinite(net.gainA) ||
    !Number.isFinite(net.gainB) ||
    net.gainA < tradePolicy.minimumGain ||
    net.gainB < tradePolicy.minimumGain
  )
    conflict('The trade does not improve both rosters after displacement costs.');
  return net;
}

function rosterCost(moves: NonNullable<ReturnType<typeof planRoster>>, traded: readonly string[]) {
  return moves
    .filter((move) => !traded.includes(move.playerId))
    .reduce(
      (cost, move) =>
        cost +
        Math.max(0, move.assessment?.value ?? 0) * tradePolicy.displacementValueWeight +
        (move.release
          ? tradePolicy.releaseCost
          : move.teamId
            ? tradePolicy.moveCost
            : tradePolicy.designationCost),
      0,
    );
}

function applyTrade(
  db: DatabaseSync,
  proposal: TradeProposal,
  now: number,
  payload: string,
  moves: NonNullable<ReturnType<typeof planRoster>>,
  net: { gainA: number; gainB: number },
) {
  const { a, b, fromA, fromB } = proposal;
  const transfers: ContractTransfer[] = [
    ...fromA.map((playerId) => ({ playerId, fromTeamId: a.teamId, toTeamId: b.teamId })),
    ...fromB.map((playerId) => ({ playerId, fromTeamId: b.teamId, toTeamId: a.teamId })),
  ];
  db.prepare(
    'INSERT INTO club_trades(id,payload,team_a,team_b,season_a,season_b,occurred_at,evidence) VALUES(?,?,?,?,?,?,?,?)',
  ).run(
    proposal.key,
    payload,
    a.teamId,
    b.teamId,
    a.seasonId,
    b.seasonId,
    now,
    JSON.stringify({ decision: proposal.evidence, moves, net }),
  );
  transferContracts(db, proposal.key, transfers, now);
  const owners = new Map<string, string>(transfers.map((t) => [t.playerId, t.toTeamId]));
  for (const move of moves) {
    const owner =
      owners.get(move.playerId) ??
      String(
        db
          .prepare("SELECT team_id FROM player_contracts WHERE player_id=? AND status='active'")
          .get(move.playerId)!.team_id,
      );
    owners.set(move.playerId, owner);
  }
  const priorAssignments = new Map<string, string>();
  for (const move of moves) {
    const old = db
      .prepare('SELECT team_id FROM player_memberships WHERE player_id=? AND ended_at IS NULL')
      .get(move.playerId);
    if (old) priorAssignments.set(move.playerId, String(old.team_id));
    assignContractedPlayer(db, move.playerId, null, undefined, owners.get(move.playerId)!, now);
  }
  for (const move of moves) {
    const owner = owners.get(move.playerId)!;
    if (move.teamId) {
      assignContractedPlayer(db, move.playerId, move.teamId, move.slot, owner, now);
      if (!transfers.some((leg) => leg.playerId === move.playerId))
        db.prepare('INSERT INTO trade_roster_moves(trade_id,player_id,team_id) VALUES(?,?,?)').run(
          proposal.key,
          move.playerId,
          owner,
        );
    } else if (move.release)
      releaseContract(
        db,
        move.playerId,
        `${proposal.key}/release/${move.playerId}`,
        now,
        'trade-roster-pressure',
      );
    else {
      db.prepare(
        `INSERT INTO player_designations(id,player_id,team_id,prior_assignment,trade_id,created_at)
        VALUES(?,?,?,?,?,?)`,
      ).run(
        `${proposal.key}/designation/${move.playerId}`,
        move.playerId,
        owner,
        priorAssignments.get(move.playerId)!,
        proposal.key,
        now,
      );
      db.prepare('UPDATE players SET public_known=1 WHERE id=?').run(move.playerId);
    }
  }
  for (const leg of transfers) {
    const destination = moves.find((m) => m.playerId === leg.playerId)!.teamId!;
    db.prepare('UPDATE players SET public_known=1 WHERE id=?').run(leg.playerId);
    db.prepare(
      'INSERT INTO trade_legs(trade_id,player_id,from_team_id,to_team_id,assignment_id) VALUES(?,?,?,?,?)',
    ).run(proposal.key, leg.playerId, leg.fromTeamId, leg.toTeamId, destination);
  }
  for (const leg of transfers)
    if (
      tradeHeadline(
        db,
        proposal.key,
        leg.fromTeamId,
        leg.toTeamId,
        leg.playerId,
        now,
        priorAssignments.get(leg.playerId),
      )
    )
      break;
}
