import type { DatabaseSync } from 'node:sqlite';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { ManagementError } from '#errors/custom-errors';
import { conflict } from '#server/application/management/errors';
import { readInjuredList } from '#server/baseball/league/workload/injured-list';
import { randomFor } from '#helpers/generation/selection';
import { assignContractedPlayer } from '#server/baseball/players/memberships';
import { releaseContract } from '#server/baseball/offseason/finance/ledger';
import { transferContracts } from '#server/baseball/offseason/finance/trade-transfer';
import { planRoster, roleCoverage, rosterBusy, type RosterPerson } from './roster-pressure.ts';
import { tradeRoot } from './settlement.ts';

export interface TradeWindow {
  seasonId: string;
  teamId: string;
  classification: string;
  seed: number;
}

export function tradeWindows(db: DatabaseSync, now: number): TradeWindow[] {
  return db
    .prepare(
      `SELECT s.id AS season_id,c.team_id,s.classification,w.seed FROM offseason_windows w
    JOIN seasons s ON s.id=w.season_id JOIN leagues l ON l.id=s.league_id
    JOIN season_clubs c ON c.season_id=s.id WHERE l.competition_kind='ordinary' AND l.archived=0
    AND s.schedule_published=1 AND NOT EXISTS(SELECT 1 FROM seasons n
      WHERE n.league_id=s.league_id AND n.number>s.number AND n.schedule_published=1)
    AND w.phase='market' AND w.round=0 AND (w.force_round=1 OR (w.paused=0 AND w.next_due<=?))
    ORDER BY s.id,c.team_id`,
    )
    .all(now)
    .map((r) => ({
      seasonId: String(r.season_id),
      teamId: String(r.team_id),
      classification: String(r.classification),
      seed: Number(r.seed),
    }));
}

/** Resolve one designation before its club can enter market capture. */
export function resolveNextWaiver(
  db: DatabaseSync,
  windows: readonly TradeWindow[],
  now: number,
  ownerId?: string,
) {
  const eligible = new Map(windows.map((w) => [w.teamId, w]));
  const designation = db
    .prepare(
      `SELECT d.*,p.role,p.player,(SELECT slot FROM player_memberships m WHERE m.player_id=d.player_id
        ORDER BY m.started_at DESC,m.rowid DESC LIMIT 1) AS prior_slot
      FROM player_designations d JOIN players p ON p.id=d.player_id
    WHERE d.resolved_at IS NULL ORDER BY d.created_at,d.id`,
    )
    .all()
    .find(
      (d) =>
        (!ownerId || d.team_id === ownerId) &&
        eligible.has(String(d.team_id)) &&
        !rosterBusy(db, [String(d.team_id), String(d.prior_assignment)]),
    );
  if (!designation) return false;
  const owner = String(designation.team_id),
    playerId = String(designation.player_id);
  const source = eligible.get(owner)!;
  const person: RosterPerson = {
    id: playerId,
    role: designation.role as RosterPerson['role'],
    profile: JSON.parse(String(designation.player)) as LeagueBatter | LeaguePitcher,
    teamId: String(designation.prior_assignment),
    slot: Number(designation.prior_slot ?? 0),
  };
  const claims = windows
    .filter(
      (w) =>
        w.classification === source.classification &&
        tradeRoot(db, w.teamId) !== tradeRoot(db, owner),
    )
    .map((w) => {
      const injured = new Set(readInjuredList(db, w.teamId).map(({ id }) => id));
      const roster = db
        .prepare(
          `SELECT p.id,p.role,p.player,m.slot FROM player_memberships m JOIN players p ON p.id=m.player_id
      WHERE m.team_id=? AND m.ended_at IS NULL AND p.retired=0`,
        )
        .all(w.teamId)
        .filter((r) => !injured.has(String(r.id)))
        .map((r) => ({
          role: r.role as RosterPerson['role'],
          slot: Number(r.slot),
          profile: JSON.parse(String(r.player)) as LeagueBatter | LeaguePitcher,
        }));
      const count = roleCoverage(
        roster,
        person.role,
        person.role === 'batter' ? (person.profile as LeagueBatter).position : undefined,
        person.role === 'pitcher' ? person.slot <= 5 : undefined,
      );
      return { ...w, count, tie: randomFor(w.seed, `${designation.id}/${w.teamId}`)() };
    })
    .sort((a, b) => a.count - b.count || a.tie - b.tie || a.teamId.localeCompare(b.teamId));
  const finish = (resolution: string, teamId?: string) =>
    db
      .prepare(
        'UPDATE player_designations SET resolved_at=?,resolution=?,claim_team_id=? WHERE id=? AND resolved_at IS NULL',
      )
      .run(now, resolution, teamId ?? null, designation.id);
  for (const claim of [...claims, source]) {
    if (rosterBusy(db, [claim.teamId])) continue;
    const plan = planRoster(db, claim.teamId, [], [person], now, true);
    // Claims and returns must use an open slot without displacing another player.
    if (!plan || plan.length !== 1 || !plan[0].teamId) continue;
    db.exec('SAVEPOINT waiver_claim');
    try {
      if (claim.teamId !== owner)
        transferContracts(
          db,
          `${designation.id}/claim`,
          [{ playerId, fromTeamId: owner, toTeamId: claim.teamId }],
          now,
        );
      assignContractedPlayer(db, playerId, plan[0].teamId, plan[0].slot, claim.teamId, now);
      finish(claim.teamId === owner ? 'returned' : 'claimed', claim.teamId);
      db.exec('RELEASE waiver_claim');
      return true;
    } catch (error) {
      db.exec('ROLLBACK TO waiver_claim; RELEASE waiver_claim');
      if (!(error instanceof ManagementError)) throw error;
    }
  }
  releaseContract(db, playerId, `${designation.id}/release`, now, 'waiver-release');
  finish('released');
  return true;
}

/** Close pending designations before a season reset removes its offseason window. */
export function resetTradeRounds(db: DatabaseSync, seasons: readonly string[], now: number) {
  for (const season of seasons) {
    const owners = db
      .prepare(
        `SELECT d.team_id,s.classification,s.seed FROM player_designations d
      JOIN season_clubs c ON c.team_id=d.team_id JOIN seasons s ON s.id=c.season_id
      WHERE c.season_id=? AND d.resolved_at IS NULL ORDER BY d.id`,
      )
      .all(season);
    const windows = tradeWindows(db, now);
    for (const owner of owners)
      resolveNextWaiver(
        db,
        [
          ...windows.filter((w) => w.teamId !== String(owner.team_id)),
          {
            seasonId: season,
            teamId: String(owner.team_id),
            classification: String(owner.classification),
            seed: Number(owner.seed),
          },
        ],
        now,
        String(owner.team_id),
      );
    if (
      db
        .prepare(
          `SELECT 1 FROM player_designations d JOIN season_clubs c ON c.team_id=d.team_id
      WHERE c.season_id=? AND d.resolved_at IS NULL LIMIT 1`,
        )
        .get(season)
    )
      conflict('Finish games involving pending designations before resetting the season.');
    db.prepare('DELETE FROM trade_rounds WHERE season_id=?').run(season);
    db.prepare('DELETE FROM trade_round_unavailable WHERE season_id=?').run(season);
  }
}
