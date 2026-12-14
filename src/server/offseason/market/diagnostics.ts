import { Buffer } from 'node:buffer';
import type { DatabaseSync } from 'node:sqlite';
import type { MarketDecisionObserver, MarketTraceOptions } from './models.ts';

/** This bounded trace store is created only inside a disposable simulator database. */
export function createMarketTraceStore(db: DatabaseSync, runId: string) {
  db.exec(`
    CREATE TABLE simulator_trace_meta (
      run_id TEXT PRIMARY KEY,
      row_count INTEGER NOT NULL DEFAULT 0,
      byte_count INTEGER NOT NULL DEFAULT 0,
      truncated INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE simulator_trace (
      id INTEGER PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES simulator_trace_meta(run_id) ON DELETE CASCADE,
      tick_id INTEGER NOT NULL,
      team_id TEXT NOT NULL,
      player_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      outcome TEXT NOT NULL,
      reason TEXT,
      details TEXT NOT NULL CHECK(json_valid(details)),
      bytes INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX simulator_trace_by_player ON simulator_trace(run_id,player_id,tick_id,id);
  `);
  db.prepare('INSERT INTO simulator_trace_meta(run_id) VALUES(?)').run(runId);
}

export function createMarketDecisionObserver(
  db: DatabaseSync,
  options: MarketTraceOptions,
): MarketDecisionObserver {
  if (
    !Number.isSafeInteger(options.maxRows) ||
    options.maxRows < 1 ||
    !Number.isSafeInteger(options.maxBytes) ||
    options.maxBytes < 1 ||
    !db.prepare('SELECT 1 FROM simulator_trace_meta WHERE run_id=?').get(options.runId)
  )
    throw new Error('The simulator trace store is unavailable.');
  return (trace) => {
    const details = JSON.stringify(trace.details ?? null);
    const bytes = Buffer.byteLength(details);
    const limit = db
      .prepare('SELECT row_count,byte_count,truncated FROM simulator_trace_meta WHERE run_id=?')
      .get(options.runId);
    if (
      !limit ||
      limit.truncated ||
      Number(limit.row_count) >= options.maxRows ||
      Number(limit.byte_count) + bytes > options.maxBytes
    ) {
      db.prepare('UPDATE simulator_trace_meta SET truncated=1 WHERE run_id=?').run(options.runId);
      return;
    }
    db.prepare(
      `INSERT INTO simulator_trace(run_id,tick_id,team_id,player_id,stage,outcome,reason,details,bytes)
       VALUES(?,?,?,?,?,?,?,?,?)`,
    ).run(
      options.runId,
      trace.tickId,
      trace.teamId,
      trace.playerId,
      trace.stage,
      trace.outcome,
      trace.reason ?? null,
      details,
      bytes,
    );
    db.prepare(
      'UPDATE simulator_trace_meta SET row_count=row_count+1,byte_count=byte_count+? WHERE run_id=?',
    ).run(bytes, options.runId);
  };
}
