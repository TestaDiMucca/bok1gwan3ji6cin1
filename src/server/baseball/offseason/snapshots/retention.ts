import type { DatabaseSync } from 'node:sqlite';

// Compact only snapshots with a durable terminal receipt. Keep unknown legacy keys intact.
const eligible = `FROM offseason_player_snapshots s
  WHERE json_extract(s.snapshot,'$.version')=1
    AND json_extract(s.snapshot,'$.operationKey')=s.operation_key
    AND json_extract(s.snapshot,'$.playerId')=s.player_id
    AND json_extract(s.snapshot,'$.teamId')=s.team_id
    AND json_type(s.snapshot,'$.base')='object' AND json_type(s.snapshot,'$.projected')='object'
    AND (
      EXISTS(SELECT 1 FROM offseason_offers o JOIN contract_operations r ON r.operation_key=o.operation_key
        WHERE o.operation_key=s.operation_key AND o.player_id=s.player_id AND o.team_id=s.team_id
          AND o.status IN ('accepted','rejected','withdrawn')
          AND NOT EXISTS(SELECT 1 FROM offseason_proposals p JOIN offseason_ticks t ON t.id=p.tick_id
            WHERE p.id=o.id AND (p.status='pending' OR t.state<>'done'
              OR EXISTS(SELECT 1 FROM offseason_clock k WHERE k.active_tick=t.id))))
      OR EXISTS(SELECT 1 FROM trade_rounds r JOIN season_clubs c ON c.season_id=r.season_id
        WHERE c.team_id=s.team_id AND s.operation_key='trade/'||r.season_id||'/'||s.team_id
          AND NOT EXISTS(SELECT 1 FROM offseason_offers o WHERE o.operation_key=s.operation_key
            AND o.player_id=s.player_id AND o.team_id=s.team_id))
    )`;

// Keep the frozen decision evidence and identities needed to explain a completed operation.
const compact = `json_object('version',2,'operationKey',s.operation_key,'playerId',s.player_id,
  'teamId',s.team_id,'role',json_extract(s.snapshot,'$.role'),
  'playerRevision',json_extract(s.snapshot,'$.playerRevision'),
  'teamRevision',json_extract(s.snapshot,'$.teamRevision'),
  'affinity',json_extract(s.snapshot,'$.affinity.value'),
  'readiness',json_extract(s.snapshot,'$.readiness'),
  'timeBurden',json_extract(s.snapshot,'$.timeBurden'),
  'evidence',json_extract(s.snapshot,'$.evidence'),
  'awardEffect',json_extract(s.snapshot,'$.awardEffect'))`;

export function snapshotRetentionCandidates(db: DatabaseSync) {
  const row = db
    .prepare(
      `SELECT count(*) AS count,
    coalesce(sum(length(cast(s.snapshot AS blob))-length(cast(${compact} AS blob))),0) AS bytes
    ${eligible}`,
    )
    .get()!;
  return { count: Number(row.count), bytes: Number(row.bytes) };
}

export function snapshotRetentionPlan(db: DatabaseSync) {
  return db
    .prepare(
      `EXPLAIN QUERY PLAN SELECT s.rowid ${eligible}
    ORDER BY s.operation_key,s.player_id,s.team_id LIMIT 128`,
    )
    .all();
}

/** Compact completed snapshots inside the writer transaction. */
export function compactPlayerSnapshots(db: DatabaseSync, limit: number) {
  if (!db.isTransaction) throw new Error('Snapshot cleanup requires a writer transaction.');
  if (limit <= 0) return 0;
  return Number(
    db
      .prepare(
        `UPDATE offseason_player_snapshots AS target SET snapshot=(
      SELECT ${compact} FROM offseason_player_snapshots s WHERE s.rowid=target.rowid)
    WHERE rowid IN (SELECT s.rowid ${eligible} ORDER BY s.operation_key,s.player_id,s.team_id LIMIT ?)`,
      )
      .run(limit).changes,
  );
}
