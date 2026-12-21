import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export function sourceFingerprint(root: string) {
  const hash = createHash('sha256');
  function visit(directory: string, relative: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const path = join(directory, entry.name);
      const name = join(relative, entry.name);
      if (entry.isDirectory()) visit(path, name);
      else if (/\.[cm]?tsx?$/.test(entry.name) && !/\.test\.[cm]?tsx?$/.test(entry.name)) {
        hash.update(name);
        hash.update(readFileSync(path));
      }
    }
  }
  visit(join(root, 'src'), 'src');
  return hash.digest('hex');
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function writeJson(path: string, value: unknown) {
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, path);
}

export function lockOutput(directory: string) {
  const path = join(directory, '.lock');
  if (existsSync(path)) {
    const pid = Number(readFileSync(path, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('The calibration lock is invalid.');
    try {
      process.kill(pid, 0);
      throw new Error(`Calibration is already running as process ${pid}.`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
    unlinkSync(path);
  }
  const fd = openSync(path, 'wx');
  try {
    writeFileSync(fd, String(process.pid));
  } finally {
    closeSync(fd);
  }
  return () => unlinkSync(path);
}

export function ensureRunDirectory(directory: string) {
  mkdirSync(directory, { recursive: true });
}
