import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { flushLongQueryLogs, trackLongReads } from '#server/infrastructure/storage/long-queries';
import { acceptWorkerChannel, serveWorkerTasks } from './thread.ts';
import { readLocal, type WorldRead } from './world-reads.ts';

const channel = acceptWorkerChannel<{ filename: string }>();
const { filename } = channel.data;
const db = trackLongReads(
  new DatabaseSync(filename, { readOnly: true, timeout: 2500 }),
  dirname(filename),
);
serveWorkerTasks(channel, async (request: WorldRead) => {
  try {
    db.exec('BEGIN');
    try {
      const view = readLocal(db, request);
      db.exec('COMMIT');
      return view;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    await flushLongQueryLogs();
  }
});
