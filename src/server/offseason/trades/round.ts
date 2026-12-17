import type { DatabaseSync } from 'node:sqlite';
import { ManagementError } from '#errors/custom-errors';
import { randomFor } from '#helpers/generation/selection';
import { tradePolicy as policy } from '#data/offseason/trade-policy';
import { captureTradeClub, tradeProposals } from './decisions.ts';
import { settleTrade, tradeRoot, type TradeProposal } from './settlement.ts';
import { resolveNextWaiver, tradeWindows } from './waivers.ts';

function tradeRoundDue(db: DatabaseSync, now: number) {
  const clock = db.prepare('SELECT paused,next_due FROM offseason_clock WHERE id=1').get()!;
  if (clock.paused) return false;
  if (clock.next_due != null && Number(clock.next_due) <= now) return true;
  return Boolean(
    db
      .prepare(
        "SELECT 1 FROM offseason_windows WHERE force_round=1 AND (phase='market' OR (phase='renewing' AND round<3)) LIMIT 1",
      )
      .get(),
  );
}

/** Run before market capture, using the existing offseason writer and clock. */
export function advanceTrades(db: DatabaseSync, now: number) {
  if (!db.isTransaction) throw new Error('Trade rounds require a writer transaction.');
  if (!tradeRoundDue(db, now)) return false;
  const windows = tradeWindows(db, now);
  if (!windows.length) return false;
  const pending = () =>
    windows.some((w) =>
      db
        .prepare('SELECT 1 FROM player_designations WHERE team_id=? AND resolved_at IS NULL')
        .get(w.teamId),
    );
  if (resolveNextWaiver(db, windows, now) && pending()) return true;
  const fresh = windows.filter(
    (w) => !db.prepare('SELECT 1 FROM trade_rounds WHERE season_id=?').get(w.seasonId),
  );
  if (!fresh.length) return false;
  const roots = new Map(fresh.map((w) => [w.teamId, tradeRoot(db, w.teamId)]));
  const pairs = fresh
    .flatMap((a, index) =>
      fresh
        .slice(index + 1, index + 1 + policy.neighbors)
        .filter(
          (b) =>
            a.classification === b.classification && roots.get(a.teamId) !== roots.get(b.teamId),
        )
        .map((b) => ({
          a,
          b,
          rank: randomFor(a.seed, `${b.seed}/${a.teamId}/${b.teamId}/trade-pair`)(),
        })),
    )
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.a.teamId.localeCompare(b.a.teamId) ||
        a.b.teamId.localeCompare(b.b.teamId),
    )
    .slice(0, policy.pairs);
  const used = new Set<string>();
  const stats = new Map<
    string,
    {
      pairs: number;
      evaluated: number;
      rejected: number;
      settlementRejections: Record<string, number>;
      trades: number;
      bestRejectedGain?: number;
    }
  >();
  for (const w of fresh)
    stats.set(w.seasonId, {
      pairs: 0,
      evaluated: 0,
      rejected: 0,
      settlementRejections: {},
      trades: 0,
    });
  for (const { a, b } of pairs) {
    if (used.has(a.teamId) || used.has(b.teamId)) continue;
    const left = captureTradeClub(db, a.teamId, a.seasonId);
    const right = captureTradeClub(db, b.teamId, b.seasonId);
    if (!left || !right) continue;
    const result = tradeProposals(left, right);
    const both = [...new Set([a.seasonId, b.seasonId])].map((id) => stats.get(id)!);
    for (const s of both) {
      s.pairs++;
      s.evaluated += result.evaluated;
      s.rejected += result.rejected;
      if (result.bestRejected)
        s.bestRejectedGain = Math.max(
          s.bestRejectedGain ?? -Infinity,
          Math.min(result.bestRejected.gainA, result.bestRejected.gainB),
        );
    }
    const outcome = settleProposals(db, result.proposals, now);
    for (const s of both) addRejections(s.settlementRejections, outcome.failed);
    if (outcome.traded) {
      used.add(a.teamId);
      used.add(b.teamId);
      for (const s of both) s.trades++;
    }
  }
  const insert = db.prepare(
    'INSERT INTO trade_rounds(season_id,tick_key,completed_at,evidence) VALUES(?,?,?,?)',
  );
  for (const [season, evidence] of stats)
    insert.run(
      season,
      `offseason/${season}`,
      now,
      JSON.stringify({ policy: policy.version, ...evidence }),
    );
  return pending();
}

export function settleProposals(db: DatabaseSync, proposals: TradeProposal[], now: number) {
  const failed: Record<string, number> = {};
  for (const proposal of proposals.slice(0, policy.settlementAttempts)) {
    db.exec('SAVEPOINT trade_settlement');
    try {
      settleTrade(db, proposal, now);
      db.exec('RELEASE trade_settlement');
      return { traded: true, failed };
    } catch (error) {
      db.exec('ROLLBACK TO trade_settlement; RELEASE trade_settlement');
      if (!(error instanceof ManagementError)) throw error;
      const reason = tradeFailureReason(error.message);
      failed[reason] = (failed[reason] ?? 0) + 1;
    }
  }
  return { traded: false, failed };
}

function tradeFailureReason(message: string) {
  if (/budget|accepting contracts|salary/i.test(message)) return 'budget';
  if (/frozen games/i.test(message)) return 'busy';
  if (/roster plan|coverage/i.test(message)) return 'roster';
  if (/improve/i.test(message)) return 'net-gain';
  if (/changed|window|available/i.test(message)) return 'stale';
  return 'constraint';
}

function addRejections(target: Record<string, number>, counts: Record<string, number>) {
  for (const [reason, count] of Object.entries(counts))
    target[reason] = (target[reason] ?? 0) + count;
}
