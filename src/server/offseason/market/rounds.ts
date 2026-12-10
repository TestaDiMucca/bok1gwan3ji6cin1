import type { DatabaseSync } from 'node:sqlite';
import { marketPolicy } from '#data/offseason/market-policy';
import { expireContract } from '#server/offseason/finance/ledger';
import { associatePlayer } from '#server/players/memberships';
import type { TickWindow, WindowRow } from './models.ts';
import { resolveProposal } from './settlement.ts';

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
  if (last && saved.phase === 'renewing') expireIncumbents(db, saved.season_id, now);
  if (last && saved.phase === 'market') {
    const live = db
      .prepare(
        `SELECT p.id FROM offseason_proposals p JOIN offseason_offers o ON o.id=p.id
      WHERE p.season_id=? AND o.status='live'`,
      )
      .all(saved.season_id);
    for (const { id } of live) resolveProposal(db, String(id), 'rejected');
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

function expireIncumbents(db: DatabaseSync, seasonId: string, now: number) {
  const rows = db
    .prepare(
      `SELECT c.player_id FROM player_contracts c JOIN season_clubs sc ON sc.team_id=c.team_id AND sc.season_id=?
    WHERE c.status='active' AND (SELECT count(*) FROM contract_season_credits x WHERE x.contract_id=c.id)>=c.seasons ORDER BY c.player_id`,
    )
    .all(seasonId);
  for (const row of rows) {
    const id = String(row.player_id),
      key = `expire/${seasonId}/${id}`;
    if (expireContract(db, id, key, now))
      associatePlayer(db, id, null, undefined, now, {
        operationKey: key,
        salary: marketPolicy.minimumSalary,
        seasons: 1,
        source: 'contract-expiry',
      });
  }
}

function finishTick(db: DatabaseSync, tick: number, now: number) {
  db.prepare("UPDATE offseason_ticks SET state='done' WHERE id=?").run(tick);
  const active = db
    .prepare("SELECT 1 FROM offseason_windows WHERE phase IN ('renewing','market') LIMIT 1")
    .get();
  const next = active ? now + marketPolicy.roundDelayMs : null;
  db.prepare('UPDATE offseason_clock SET active_tick=NULL,next_due=? WHERE id=1').run(next);
  db.prepare("UPDATE offseason_windows SET next_due=? WHERE phase IN ('renewing','market')").run(
    next,
  );
}
