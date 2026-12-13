import type { DatabaseSync } from 'node:sqlite';
import { ManagementError } from '#errors/custom-errors';
import { conflict } from '#server/management/errors';
import { choosePlayerOffer } from '#server/offseason/evaluation/preferences';
import { assignContractPlayer, renewContract } from '#server/offseason/finance/operations';
import { validClub } from './proposals.ts';
import type { Proposal, TickClub, TickWindow } from './models.ts';

interface StoredProposal {
  id: string;
  team_id: string;
  player_id: string;
  season_id: string;
  data: string;
}

/** One queued operation settles one person, or one club's renewal batch. */
export function settleNext(db: DatabaseSync, tick: number, now: number) {
  const renewal = db
    .prepare(
      "SELECT team_id FROM offseason_proposals WHERE tick_id=? AND status='pending' AND phase='renewing' ORDER BY team_id LIMIT 1",
    )
    .get(tick);
  if (renewal) {
    const proposals = db
      .prepare(
        "SELECT * FROM offseason_proposals WHERE tick_id=? AND team_id=? AND status='pending' ORDER BY id",
      )
      .all(tick, renewal.team_id) as unknown as StoredProposal[];
    settleRenewals(db, tick, proposals, now);
    return;
  }
  const player = db
    .prepare(
      "SELECT player_id FROM offseason_proposals WHERE tick_id=? AND status='pending' ORDER BY player_id LIMIT 1",
    )
    .get(tick);
  if (!player) {
    db.prepare("UPDATE offseason_ticks SET state='finishing' WHERE id=?").run(tick);
    return;
  }
  const group = db
    .prepare(
      "SELECT * FROM offseason_proposals WHERE tick_id=? AND player_id=? AND status='pending' ORDER BY id",
    )
    .all(tick, player.player_id) as unknown as StoredProposal[];
  settlePlayer(db, tick, group, now);
}

function settleRenewals(db: DatabaseSync, tick: number, rows: StoredProposal[], now: number) {
  const first = rows[0];
  const club = db
    .prepare('SELECT * FROM offseason_tick_clubs WHERE tick_id=? AND team_id=?')
    .get(tick, first.team_id) as unknown as TickClub;
  const window = tickWindow(db, tick, first.season_id);
  const proposals = rows.map((row) => JSON.parse(row.data) as Proposal);
  const ok = withSettlement(db, () => {
    if (!validClub(db, club, window)) conflict();
    for (const proposal of proposals) assertPerson(db, proposal, true);
    for (const proposal of proposals) {
      const winner = choosePlayerOffer([proposal], proposal.preferences, tick);
      if (!winner) {
        resolveProposal(db, proposal.id, 'rejected');
        continue;
      }
      renewContract(
        db,
        proposal.playerId,
        {
          operationKey: `${proposal.id}/settle`,
          offerId: proposal.id,
          salary: proposal.salary,
          seasons: proposal.seasons,
          source: 'automatic-renewal',
        },
        now,
      );
      resolveProposal(db, proposal.id, 'accepted');
    }
  });
  if (!ok) for (const row of rows) resolveProposal(db, row.id, 'stale');
}

function settlePlayer(db: DatabaseSync, tick: number, rows: StoredProposal[], now: number) {
  const valid: Proposal[] = [];
  for (const row of rows) {
    const proposal = JSON.parse(row.data) as Proposal;
    const club = db
      .prepare('SELECT * FROM offseason_tick_clubs WHERE tick_id=? AND team_id=?')
      .get(tick, row.team_id) as unknown as TickClub;
    const legal = withSettlement(db, () => {
      if (!validClub(db, club, tickWindow(db, tick, row.season_id))) conflict();
      assertPerson(db, proposal, false);
    });
    if (legal) valid.push(proposal);
    else resolveProposal(db, row.id, 'stale');
  }
  if (!valid.length) return;
  const winner = choosePlayerOffer(valid, valid[0].preferences, tick);
  let accepted: string | null = null;
  if (winner) {
    const ok = withSettlement(db, () =>
      assignContractPlayer(
        db,
        {
          ...winner,
          operationKey: `${winner.id}/settle`,
          offerId: winner.id,
          source: 'automatic-market',
          teamRevision: winner.teamRevision,
        },
        now,
      ),
    );
    if (ok) accepted = winner.id;
    else resolveProposal(db, winner.id, 'stale');
  }
  for (const proposal of valid)
    if (proposal.id !== winner?.id || accepted)
      resolveProposal(db, proposal.id, proposal.id === accepted ? 'accepted' : 'rejected');
}

function assertPerson(db: DatabaseSync, proposal: Proposal, renewal: boolean) {
  const person = db
    .prepare(
      `SELECT p.revision,p.retired,m.team_id,c.status FROM players p
    LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    LEFT JOIN player_contracts c ON c.player_id=p.id AND c.status='active' WHERE p.id=?`,
    )
    .get(proposal.playerId);
  if (!person || person.retired || person.revision !== proposal.playerRevision) conflict();
  if (
    renewal ? person.team_id !== proposal.teamId : person.team_id !== null || person.status !== null
  )
    conflict();
}

function tickWindow(db: DatabaseSync, tick: number, seasonId: string) {
  return db
    .prepare('SELECT * FROM offseason_tick_windows WHERE tick_id=? AND season_id=?')
    .get(tick, seasonId) as unknown as TickWindow;
}

export function resolveProposal(
  db: DatabaseSync,
  id: string,
  status: 'accepted' | 'rejected' | 'stale',
) {
  const offer = db
    .prepare("SELECT team_id FROM offseason_offers WHERE id=? AND status='live'")
    .get(id);
  if (offer) {
    db.prepare('UPDATE offseason_offers SET status=?,revision=revision+1 WHERE id=?').run(
      status === 'stale' ? 'withdrawn' : status,
      id,
    );
    db.prepare('UPDATE club_budgets SET revision=revision+1 WHERE team_id=?').run(offer.team_id);
  }
  db.prepare('UPDATE offseason_proposals SET status=? WHERE id=?').run(status, id);
}

function withSettlement(db: DatabaseSync, work: () => void) {
  db.exec('SAVEPOINT market_settlement');
  try {
    work();
    db.exec('RELEASE market_settlement');
    return true;
  } catch (error) {
    db.exec('ROLLBACK TO market_settlement; RELEASE market_settlement');
    if (error instanceof ManagementError) return false;
    throw error;
  }
}
