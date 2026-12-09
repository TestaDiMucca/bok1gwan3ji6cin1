import { mkdirSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

type LeaseKind = 'runner' | 'publication';

export function acquireWorldLease(directory: string, kind: LeaseKind = 'runner') {
  mkdirSync(directory, { recursive: true });
  const canonical = realpathSync(directory);
  // A separate SQLite file lets the OS release the lease on exit without blocking game writes.
  const lease = new DatabaseSync(resolve(canonical, `.world-${kind}.sqlite`), { timeout: 0 });
  try {
    lease.exec('BEGIN IMMEDIATE');
  } catch (error) {
    lease.close();
    if (
      error instanceof Error &&
      'errcode' in error &&
      (error.errcode === 5 || error.errcode === 6)
    ) {
      const owner =
        kind === 'runner'
          ? 'Stop its server or wait for the other development command.'
          : 'Wait for the other setup or development command.';
      throw new Error(`The world in ${canonical} is busy. ${owner}`, { cause: error });
    }
    throw error;
  }
  const close = () => {
    if (lease.isOpen) lease.close();
  };
  return { directory: canonical, close, [Symbol.dispose]: close };
}
