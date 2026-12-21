import type { DatabaseSync } from 'node:sqlite';
import { ManagementError } from '#errors/custom-errors';
import { randomFor } from '#helpers/generation/selection';
import { tradePolicy as policy } from '#data/offseason/trade-policy';
import { captureTradeClub, tradeProposals } from './decisions.ts';
import { settleTrade, tradeRoots, type TradeProposal } from './settlement.ts';
import { resolveNextWaiver, tradeWindows, type TradeWindow } from './waivers.ts';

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
  const receipts = db
    .prepare(
      `SELECT season_id,evidence FROM trade_rounds
    WHERE season_id IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify([...new Set(windows.map((w) => w.seasonId))]));
  const completed = new Set(receipts.map((r) => String(r.season_id)));
  const fresh = new Set(windows.filter((w) => !completed.has(w.seasonId)).map((w) => w.seasonId));
  if (!fresh.size) return false;
  const used = new Set<string>();
  const usedBySeason = new Map<string, string[]>();
  for (const receipt of receipts) {
    const evidence = JSON.parse(String(receipt.evidence)) as { usedTeams?: string[] };
    const teams = evidence.usedTeams ?? [];
    usedBySeason.set(String(receipt.season_id), teams);
    for (const id of teams) used.add(id);
  }
  const unavailable = new Set(
    db
      .prepare(
        `SELECT team_id FROM trade_round_unavailable
    WHERE season_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(windows.map((w) => w.seasonId)))
      .map((r) => String(r.team_id)),
  );
  const { stats, served, newlyUsed } = runTradePairs(db, now, windows, fresh, used, unavailable);
  const insert = db.prepare(
    'INSERT INTO trade_rounds(season_id,tick_key,completed_at,evidence) VALUES(?,?,?,?)',
  );
  for (const season of served) {
    insert.run(
      season,
      `offseason/${season}`,
      now,
      JSON.stringify({
        policy: policy.version,
        ...stats.get(season),
        usedTeams: newlyUsed.get(season) ?? [],
      }),
    );
  }
  // A completed opponent may trade with a newly eligible season in a later batch.
  for (const [season, teams] of newlyUsed) {
    if (!completed.has(season)) continue;
    db.prepare(
      "UPDATE trade_rounds SET evidence=json_set(evidence,'$.usedTeams',json(?)) WHERE season_id=?",
    ).run(JSON.stringify([...(usedBySeason.get(season) ?? []), ...teams]), season);
  }
  return served.size < fresh.size;
}

function runTradePairs(
  db: DatabaseSync,
  now: number,
  windows: readonly TradeWindow[],
  fresh: ReadonlySet<string>,
  used: Set<string>,
  unavailable: Set<string>,
) {
  const roots = tradeRoots(
    db,
    windows.map((w) => w.teamId),
  );
  const initiallyBlocked = new Set([...used, ...unavailable]);
  const initialBlocked = used.size + unavailable.size;
  const pairs = candidatePairs(windows, roots, fresh, initiallyBlocked);
  const stats = new Map(
    [...fresh].map((id) => [
      id,
      {
        pairs: 0,
        evaluated: 0,
        rejected: 0,
        settlementRejections: {} as Record<string, number>,
        trades: 0,
        bestRejectedGain: undefined as number | undefined,
      },
    ]),
  );
  const served = new Set<string>();
  const attempted = new Set<(typeof pairs)[number]>();
  const newlyUsed = new Map<string, string[]>();
  const markUnavailable = (window: (typeof windows)[number]) => {
    unavailable.add(window.teamId);
    db.prepare('INSERT OR IGNORE INTO trade_round_unavailable(season_id,team_id) VALUES(?,?)').run(
      window.seasonId,
      window.teamId,
    );
  };
  const blocked = (pair: (typeof pairs)[number]) =>
    [pair.a.teamId, pair.b.teamId].some((id) => used.has(id) || unavailable.has(id));
  let work = 0;
  function consider(pair: (typeof pairs)[number]) {
    const { a, b } = pair;
    if (attempted.has(pair) || blocked(pair)) return;
    attempted.add(pair);
    work++;
    const left = captureTradeClub(db, a.teamId, a.seasonId);
    if (!left) {
      markUnavailable(a);
      return;
    }
    const right = captureTradeClub(db, b.teamId, b.seasonId);
    if (!right) {
      markUnavailable(b);
      return;
    }
    const result = tradeProposals(left, right);
    const both = [...new Set([a.seasonId, b.seasonId])].filter((id) => fresh.has(id));
    for (const id of both) {
      served.add(id);
      const s = stats.get(id)!;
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
    for (const id of both) addRejections(stats.get(id)!.settlementRejections, outcome.failed);
    if (outcome.traded) {
      for (const window of [a, b]) {
        used.add(window.teamId);
        const teams = newlyUsed.get(window.seasonId) ?? [];
        teams.push(window.teamId);
        newlyUsed.set(window.seasonId, teams);
      }
      for (const id of both) stats.get(id)!.trades++;
    }
  }
  // Give every season an opportunity before spending the remaining pair budget.
  for (const season of fresh) {
    if (served.has(season)) continue;
    let possible = false;
    for (const pair of pairs) {
      if (pair.a.seasonId !== season && pair.b.seasonId !== season) continue;
      if (attempted.has(pair) || blocked(pair)) continue;
      possible = true;
      if (work >= policy.pairs) break;
      consider(pair);
      if (served.has(season)) break;
      possible = false;
    }
    // Rebuild neighbors next turn if this turn made any clubs unavailable.
    if (!possible && !served.has(season) && initialBlocked === used.size + unavailable.size)
      served.add(season);
    if (work >= policy.pairs) break;
  }
  for (const pair of pairs) {
    if (work >= policy.pairs) break;
    if (fresh.has(pair.a.seasonId) || fresh.has(pair.b.seasonId)) consider(pair);
  }
  return { stats, served, newlyUsed };
}

/** Compare nearby compatible organizations within each classification. */
function candidatePairs(
  windows: readonly TradeWindow[],
  roots: ReadonlyMap<string, string | undefined>,
  fresh: ReadonlySet<string>,
  blocked: ReadonlySet<string>,
) {
  const classes = new Map<string, TradeWindow[]>();
  for (const window of windows) {
    const group = classes.get(window.classification) ?? [];
    group.push(window);
    classes.set(window.classification, group);
  }
  const pairs: { a: TradeWindow; b: TradeWindow; rank: number }[] = [];
  for (const group of classes.values())
    for (const [index, a] of group.entries()) {
      if (blocked.has(a.teamId)) continue;
      let neighbors = 0;
      for (let j = index + 1; j < group.length && neighbors < policy.neighbors; j++) {
        const b = group[j];
        if (blocked.has(b.teamId) || roots.get(a.teamId) === roots.get(b.teamId)) continue;
        neighbors++;
        if (!fresh.has(a.seasonId) && !fresh.has(b.seasonId)) continue;
        pairs.push({
          a,
          b,
          rank: randomFor(a.seed, `${b.seed}/${a.teamId}/${b.teamId}/trade-pair`)(),
        });
      }
    }
  return pairs.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.a.teamId.localeCompare(b.a.teamId) ||
      a.b.teamId.localeCompare(b.b.teamId),
  );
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
