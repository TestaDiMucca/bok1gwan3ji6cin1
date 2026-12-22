import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { restoreWriteError, serializeWriteError } from './write-errors.ts';
import { createWriteQueue } from './write-queue.ts';

it('serializes SQLite and plain-object errors without coercing them to [object Object]', async () => {
  const reported = restoreWriteError(
    serializeWriteError({ message: 'Database busy', code: 'SQLITE_BUSY', errcode: 5 }),
  );
  expect(reported).toMatchObject({ message: 'Database busy', code: 'SQLITE_BUSY', errcode: 5 });
  expect(serializeWriteError({ code: 'failed', detail: { stage: 'open' } }).message).toContain(
    "stage: 'open'",
  );

  const directory = mkdtempSync(join(tmpdir(), 'baseball-write-error-'));
  const queue = createWriteQueue(join(directory, 'test.sqlite'));
  try {
    await expect(
      queue.write([{ sql: 'INSERT INTO missing_table VALUES (1)', values: [] }]),
    ).rejects.toMatchObject({
      message: expect.stringContaining('no such table: missing_table'),
      code: 'ERR_SQLITE_ERROR',
      errcode: 1,
      stack: expect.stringContaining('write-worker'),
    });
  } finally {
    await queue.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('commits a write while Node reports watch dependencies', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-watch-'));
  const filename = join(directory, 'test.sqlite');
  const entry = join(directory, 'entry.mjs');
  const moduleUrl = new URL('./write-queue.ts', import.meta.url).href;
  writeFileSync(
    entry,
    `
    import { createWriteQueue } from ${JSON.stringify(moduleUrl)};
    const queue = createWriteQueue(${JSON.stringify(filename)});
    try {
      await queue.write([
        { sql: 'CREATE TABLE probe (n INTEGER)', values: [] },
        { sql: 'INSERT INTO probe VALUES (?)', values: [42] },
      ]);
    } finally {
      await queue.close();
    }
  `,
  );
  // Match the environment and IPC of a Node watch-mode child without starting an OS file watcher.
  const child = fork(entry, [], {
    execArgv: ['--conditions=source'],
    env: { ...process.env, WATCH_REPORT_DEPENDENCIES: '1' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    timeout: 3500,
  });
  let output = '';
  child.stdout?.on('data', (chunk) => {
    output += chunk;
  });
  child.stderr?.on('data', (chunk) => {
    output += chunk;
  });
  const dependencies: string[] = [];
  child.on('message', (message: { 'watch:import'?: string[] }) => {
    dependencies.push(...(message['watch:import'] ?? []));
  });
  try {
    const [code] = await once(child, 'close');
    expect(code, output).toBe(0);
    expect(dependencies.some((dependency) => dependency.endsWith('/write-worker.ts'))).toBe(true);
    const database = new DatabaseSync(filename, { readOnly: true });
    try {
      expect(database.prepare('SELECT n FROM probe').get()?.n).toBe(42);
    } finally {
      database.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('keeps the event loop and another world responsive during a held writer lock', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-world-lock-'));
  const filename = join(directory, 'first.sqlite');
  const otherFilename = join(directory, 'second.sqlite');
  const first = new DatabaseSync(filename);
  const second = new DatabaseSync(otherFilename);
  first.exec('PRAGMA journal_mode=WAL; CREATE TABLE probe(n INTEGER); INSERT INTO probe VALUES(0)');
  second.exec('PRAGMA journal_mode=WAL; CREATE TABLE probe(n INTEGER)');
  const queue = createWriteQueue(filename);
  const other = createWriteQueue(otherFilename);
  try {
    first.exec('BEGIN IMMEDIATE');
    const pending = queue.write([
      { sql: 'UPDATE probe SET n=1 WHERE n=0', values: [], expectChanges: 1 },
    ]);
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    expect(first.prepare('SELECT n FROM probe').get()?.n).toBe(0);
    await other.write([{ sql: 'INSERT INTO probe VALUES(2)', values: [] }]);
    expect(second.prepare('SELECT n FROM probe').get()?.n).toBe(2);
    first.exec('COMMIT');
    await pending;
    await expect(
      queue.write([{ sql: 'UPDATE probe SET n=3 WHERE n=0', values: [], expectChanges: 1 }]),
    ).rejects.toThrow('checkpoint changed');
    expect(first.prepare('SELECT n FROM probe').get()?.n).toBe(1);
  } finally {
    if (first.isTransaction) first.exec('ROLLBACK');
    await queue.close();
    await other.close();
    first.close();
    second.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('rejects excess writes before admission', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-queue-bound-'));
  const filename = join(directory, 'test.sqlite');
  const db = new DatabaseSync(filename);
  db.exec('CREATE TABLE probe(n INTEGER)');
  const queue = createWriteQueue(filename);
  try {
    const results = await Promise.allSettled(
      Array.from({ length: 33 }, (_, n) =>
        queue.write([{ sql: 'INSERT INTO probe VALUES(?)', values: [n] }]),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(32);
    expect(results[32]).toMatchObject({ status: 'rejected', reason: { statusCode: 503 } });
    expect(db.prepare('SELECT count(*) AS n FROM probe').get()?.n).toBe(32);
  } finally {
    await queue.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it('admits background writes in order when the queue is full', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-queue-wait-'));
  const filename = join(directory, 'test.sqlite');
  const db = new DatabaseSync(filename);
  db.exec('CREATE TABLE probe(n INTEGER)');
  const queue = createWriteQueue(filename);
  try {
    const requests = Array.from({ length: 45 }, (_, n) =>
      queue.writeResult([{ sql: 'INSERT INTO probe VALUES(?)', values: [n] }], true),
    );
    await Promise.all(requests);
    expect(db.prepare('SELECT n FROM probe ORDER BY rowid').all()).toEqual(
      Array.from({ length: 45 }, (_, n) => ({ n })),
    );
  } finally {
    await queue.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
