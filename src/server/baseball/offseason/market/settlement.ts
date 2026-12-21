import type { DatabaseSync } from 'node:sqlite';
import { ManagementError } from '#errors/custom-errors';
import { conflict } from '#server/application/management/errors';
import { assertPlayerEligible } from '#server/baseball/players/ecosystems';
import {
  choosePlayerOffer,
  type OfferChoiceObservation,
} from '#server/baseball/offseason/evaluation/preferences';
import { assignContractPlayer, renewContract } from '#server/baseball/offseason/finance/operations';
import { validClub } from './proposals.ts';
import type { MarketDecisionObserver, Proposal, TickClub, TickWindow } from './models.ts';

interface StoredProposal {
  id: string;
  team_id: string;
  player_id: string;
  season_id: string;
  data: string;
}

/** One queued operation settles one person, or one club's renewal batch. */
export function settleNext(
  db: DatabaseSync,
  tick: number,
  now: number,
  observer?: MarketDecisionObserver,
) {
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
    settleRenewals(db, tick, proposals, now, observer);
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
  settlePlayer(db, tick, group, now, observer);
}

function settleRenewals(
  db: DatabaseSync,
  tick: number,
  rows: StoredProposal[],
  now: number,
  observer?: MarketDecisionObserver,
) {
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
      const winner = choosePlayerOffer(
        [proposal],
        proposal.preferences,
        tick,
        undefined,
        (decision) => recordChoice(observer, tick, decision),
      );
      if (!winner) {
        resolveProposal(db, proposal.id, 'rejected');
        recordSettlement(observer, tick, proposal, 'rejected');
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
      recordSettlement(observer, tick, proposal, 'accepted');
    }
  });
  if (!ok)
    for (const row of rows) {
      resolveProposal(db, row.id, 'stale');
      recordSettlement(observer, tick, JSON.parse(row.data) as Proposal, 'stale');
    }
}

function settlePlayer(
  db: DatabaseSync,
  tick: number,
  rows: StoredProposal[],
  now: number,
  observer?: MarketDecisionObserver,
) {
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
    else {
      resolveProposal(db, row.id, 'stale');
      recordSettlement(observer, tick, proposal, 'stale');
    }
  }
  if (!valid.length) return;
  const winner = choosePlayerOffer(valid, valid[0].preferences, tick, undefined, (decision) =>
    recordChoice(observer, tick, decision),
  );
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
    else {
      resolveProposal(db, winner.id, 'stale');
      recordSettlement(observer, tick, winner, 'stale');
    }
  }
  for (const proposal of valid) {
    if (proposal.id !== winner?.id || accepted) {
      const outcome = proposal.id === accepted ? 'accepted' : 'rejected';
      resolveProposal(db, proposal.id, outcome);
      recordSettlement(observer, tick, proposal, outcome);
    }
  }
}

function recordChoice(
  observer: MarketDecisionObserver | undefined,
  tickId: number,
  decision: OfferChoiceObservation<Proposal>,
) {
  observer?.({
    tickId,
    teamId: decision.offer.teamId,
    playerId: decision.offer.playerId,
    stage: 'settlement',
    outcome: decision.selected ? 'selected-offer' : 'offer-scored',
    details: decision,
  });
}

function recordSettlement(
  observer: MarketDecisionObserver | undefined,
  tickId: number,
  proposal: Proposal,
  outcome: 'accepted' | 'rejected' | 'stale',
) {
  observer?.({
    tickId,
    teamId: proposal.teamId,
    playerId: proposal.playerId,
    stage: 'settlement',
    outcome,
    details: { offerId: proposal.id },
  });
}

function assertPerson(db: DatabaseSync, proposal: Proposal, renewal: boolean) {
  assertPlayerEligible(db, proposal.playerId, proposal.teamId);
  const person = db
    .prepare(
      `SELECT p.revision,p.retired,m.team_id,c.status,c.team_id AS employer_team_id FROM players p
    LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
    LEFT JOIN player_contracts c ON c.player_id=p.id AND c.status='active' WHERE p.id=?`,
    )
    .get(proposal.playerId);
  if (!person || person.retired || person.revision !== proposal.playerRevision) conflict();
  if (
    renewal
      ? person.employer_team_id !== proposal.teamId || person.status !== 'active'
      : person.team_id !== null || person.status !== null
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
