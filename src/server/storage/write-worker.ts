import { DatabaseSync } from 'node:sqlite';
import { workerData } from 'node:worker_threads';
import { inTransaction } from './database.ts';
import { serializeWriteError, type WriteReply } from './write-errors.ts';
import type { WriteStatement, WriteWorkerData } from './write-queue.ts';

const { filename, port } = workerData as WriteWorkerData;
const database = new DatabaseSync(filename, { timeout: 5000 });
const prepared = new Map<string, ReturnType<DatabaseSync['prepare']>>();

port.on('message', (batch: readonly (readonly WriteStatement[])[]) => {
  let replies: WriteReply[];
  try {
    replies = inTransaction(database, () => batch.map(writeRequest));
  } catch (error) {
    replies = batch.map(() => ({ ok: false, error: serializeWriteError(error) }));
  }
  port.postMessage(replies);
});

function writeRequest(statements: readonly WriteStatement[]): WriteReply {
  database.exec('SAVEPOINT request');
  try {
    for (const { sql, values, expectChanges } of statements) {
      let query = prepared.get(sql);
      if (!query) {
        query = database.prepare(sql);
        prepared.set(sql, query);
      }
      const { changes } = query.run(...values);
      if (expectChanges !== undefined && changes !== expectChanges)
        throw new Error('A league checkpoint changed before it could be saved.');
    }
    database.exec('RELEASE request');
    return { ok: true };
  } catch (error) {
    database.exec('ROLLBACK TO request; RELEASE request');
    return { ok: false, error: serializeWriteError(error) };
  }
}
