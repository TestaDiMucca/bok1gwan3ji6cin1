import { createHash } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';

// Log reads that delay the caller for at least this many milliseconds.
export const longQueryThresholdMs = 4000;

type ReadLog = (entry: { elapsedMs: number; queryId: string; caller: string }) => void;

/** Time prepared reads on this connection. Bound values never enter the log. */
export function trackLongReads(
  db: DatabaseSync,
  directory?: string,
  log: ReadLog | undefined = directory ? fileLog(directory) : undefined,
  thresholdMs = longQueryThresholdMs,
  clock = () => performance.now(),
): DatabaseSync {
  if (!log) return db;
  const writeLog = log;
  const prepare = db.prepare.bind(db);
  Object.defineProperty(db, 'prepare', {
    configurable: true,
    value(sql: string, options?: Parameters<DatabaseSync['prepare']>[1]) {
      const statement = prepare(sql, options);
      if (/^\s*(SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(sql)) instrument(statement, sql);
      return statement;
    },
  });
  function instrument(statement: StatementSync, sql: string) {
    const record = (elapsedMs: number) => {
      if (elapsedMs < thresholdMs) return;
      const queryId = createHash('sha256')
        .update(sql.replace(/\s+/g, ' ').trim())
        .digest('hex')
        .slice(0, 16);
      const caller =
        new Error().stack
          ?.split('\n')
          .slice(2)
          .find((line) => !line.includes('long-queries.'))
          ?.trim() ?? 'unknown';
      writeLog({ elapsedMs: Math.round(elapsedMs), queryId, caller });
    };
    const finish = (start: number) => record(clock() - start);
    for (const method of ['get', 'all'] as const) {
      const original = statement[method].bind(statement) as (...args: unknown[]) => unknown;
      Object.defineProperty(statement, method, {
        configurable: true,
        value(...args: unknown[]) {
          const start = clock();
          try {
            return original(...args);
          } finally {
            finish(start);
          }
        },
      });
    }
    const iterate = statement.iterate.bind(statement) as (
      ...args: never[]
    ) => IterableIterator<unknown>;
    Object.defineProperty(statement, 'iterate', {
      configurable: true,
      value: function (...args: never[]) {
        let elapsedMs = 0;
        let logged = false;
        function measure<T>(work: () => T): T {
          const start = clock();
          try {
            return work();
          } finally {
            elapsedMs += clock() - start;
            if (!logged && elapsedMs >= thresholdMs) {
              logged = true;
              record(elapsedMs);
            }
          }
        }
        const iterator = measure(() => iterate(...args));
        return {
          next(...values: [] | [unknown]) {
            return measure(() => iterator.next(...values));
          },
          return: iterator.return ? () => measure(() => iterator.return!()) : undefined,
          [Symbol.iterator]() {
            return this;
          },
        };
      },
    });
  }
  return db;
}

const pendingLogs = new Set<Promise<void>>();

export async function flushLongQueryLogs() {
  await Promise.all(pendingLogs);
}

function fileLog(directory: string): ReadLog {
  return (entry) => {
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n';
    const pending = appendFile(join(directory, 'long-queries.log'), line).catch(
      (error: unknown) => {
        console.error('Could not write the long query log.', error);
      },
    );
    pendingLogs.add(pending);
    void pending.finally(() => pendingLogs.delete(pending));
  };
}
