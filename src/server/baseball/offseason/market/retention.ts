import type { DatabaseSync } from 'node:sqlite';
import {
  compactPlayerSnapshots,
  snapshotRetentionCandidates,
} from '#server/baseball/offseason/snapshots/retention';

// Limit all retained history work in one writer transaction.
const batchSize = 128;

// Completed ticks cannot settle again. Keep the club rows and candidate cursors for the simulator.
const eligible = `FROM offseason_tick_clubs c JOIN offseason_ticks t ON t.id=c.tick_id
  WHERE t.state='done' AND c.collected=1 AND c.data<>'{}'
    AND NOT EXISTS(SELECT 1 FROM offseason_clock k WHERE k.active_tick=t.id)
    AND NOT EXISTS(SELECT 1 FROM offseason_tick_windows w WHERE w.tick_id=t.id AND w.finished=0)
    AND NOT EXISTS(SELECT 1 FROM offseason_proposals p WHERE p.tick_id=t.id AND p.status='pending')
    AND NOT EXISTS(SELECT 1 FROM offseason_proposals p JOIN offseason_offers o ON o.id=p.id
      WHERE p.tick_id=t.id AND o.status='live')`;

export function marketRetentionCandidates(db: DatabaseSync) {
  const row = db
    .prepare(
      `SELECT count(*) AS count, coalesce(sum(length(cast(c.data AS blob))-2),0) AS bytes ${eligible}`,
    )
    .get()!;
  const snapshots = snapshotRetentionCandidates(db);
  return {
    count: Number(row.count) + snapshots.count,
    bytes: Number(row.bytes) + snapshots.bytes,
  };
}

/** Run inside the world writer transaction after a backup. */
export function compactMarketHistory(db: DatabaseSync) {
  if (!db.isTransaction) throw new Error('Market cleanup requires a writer transaction.');
  const result = db
    .prepare(
      `UPDATE offseason_tick_clubs SET data='{}'
    WHERE (tick_id,team_id) IN (SELECT c.tick_id,c.team_id ${eligible}
      ORDER BY c.tick_id,c.team_id LIMIT ?)`,
    )
    .run(batchSize);
  const clubs = Number(result.changes);
  return clubs + compactPlayerSnapshots(db, batchSize - clubs);
}

export function marketRetentionPlan(db: DatabaseSync) {
  return db
    .prepare(
      `EXPLAIN QUERY PLAN SELECT c.tick_id,c.team_id ${eligible}
    ORDER BY c.tick_id,c.team_id LIMIT 128`,
    )
    .all();
}
