import { expireIncumbents } from './expiry.ts';
import type { DatabaseSync } from 'node:sqlite';
import { marketPolicy } from '#data/offseason/market-policy';
import type { TickWindow, WindowRow } from './models.ts';
import { resolveProposal } from './settlement.ts';
import { reviewNextFarm } from './farm-acquisitions.ts';
import { finishPoolMarket } from '#server/baseball/offseason/pool/retirement';

/** Expiry and the phase transition are atomic; new free agents join the next tick. */
export function finishNextWindow(db: DatabaseSync, tick: number, now: number) {
  const saved = db
    .prepare(
      'SELECT * FROM offseason_tick_windows WHERE tick_id=? AND finished=0 ORDER BY season_id LIMIT 1',
    )
    .get(tick) as unknown as TickWindow | undefined;
  if (!saved) {
    finishTick(db, tick, now);
    return;
  }
  const current = db
    .prepare('SELECT * FROM offseason_windows WHERE season_id=?')
    .get(saved.season_id) as unknown as WindowRow | undefined;
  const active =
    current && current.revision === saved.revision && (!current.paused || current.force_round);
  if (
    active &&
    saved.phase === 'market' &&
    saved.round === marketPolicy.marketRounds &&
    reviewNextFarm(db, tick, saved.season_id, now)
  )
    return;
  if (active && saved.phase === 'market' && saved.round === marketPolicy.marketRounds) {
    closeMarketOffers(db, saved.season_id);
    if (finishPoolMarket(db, saved.season_id, now)) return;
  }
  if (active) advanceWindow(db, saved, now);
  db.prepare('UPDATE offseason_tick_windows SET finished=1 WHERE tick_id=? AND season_id=?').run(
    tick,
    saved.season_id,
  );
}

function advanceWindow(db: DatabaseSync, saved: TickWindow, now: number) {
  const last =
    saved.round ===
    (saved.phase === 'renewing' ? marketPolicy.renewalRounds : marketPolicy.marketRounds);
  if (last && saved.phase === 'renewing' && !expireIncumbents(db, saved.season_id, now)) {
    db.prepare(
      'UPDATE offseason_windows SET round=?,force_round=0,next_due=NULL,revision=revision+1 WHERE season_id=?',
    ).run(marketPolicy.renewalRounds, saved.season_id);
    return;
  }
  const phase = last ? (saved.phase === 'renewing' ? 'market' : 'repair') : saved.phase;
  db.prepare(
    `UPDATE offseason_windows SET phase=?,round=?,force_round=0,revision=revision+1,
    next_due=?,blocked_reason=NULL WHERE season_id=?`,
  ).run(
    phase,
    last ? 0 : saved.round,
    phase === 'repair' ? null : now + marketPolicy.roundDelayMs,
    saved.season_id,
  );
}

function closeMarketOffers(db: DatabaseSync, seasonId: string) {
  const live = db
    .prepare(
      `SELECT p.id FROM offseason_proposals p JOIN offseason_offers o ON o.id=p.id
    WHERE p.season_id=? AND o.status='live'`,
    )
    .all(seasonId);
  for (const { id } of live) resolveProposal(db, String(id), 'rejected');
}

function finishTick(db: DatabaseSync, tick: number, now: number) {
  db.prepare("UPDATE offseason_ticks SET state='done' WHERE id=?").run(tick);
  const active = db
    .prepare(
      "SELECT 1 FROM offseason_windows WHERE (phase='renewing' AND round<3) OR phase='market' LIMIT 1",
    )
    .get();
  const next = active ? now + marketPolicy.roundDelayMs : null;
  db.prepare('UPDATE offseason_clock SET active_tick=NULL,next_due=? WHERE id=1').run(next);
  db.prepare(
    "UPDATE offseason_windows SET next_due=? WHERE (phase='renewing' AND round<3) OR phase='market'",
  ).run(next);
}
