import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';

const directory = mkdtempSync(join(tmpdir(), 'baseball-browser-'));
const database = openLeagueDatabase(directory);
try {
  initializeLeague(database, { seed: 2000, preset: 'short' });
} finally {
  database.close();
}

const app = buildApp({
  dataDirectory: directory,
  exhibitionPitchMs: 22,
  leaguePacing: { pitchMs: 18, slatePauseMs: 2500 },
  webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
});
async function close() {
  await app.close();
  rmSync(directory, { recursive: true, force: true });
}

process.once('SIGTERM', () => void close());
try {
  await app.listen({ port: 4417, host: '127.0.0.1' });
} catch (error) {
  await close();
  throw error;
}
