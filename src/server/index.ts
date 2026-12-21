import { fileURLToPath } from 'node:url';
import { configuredLeagueDuration } from '#server/baseball/league/running/pacing-options';
import { leagueDataDirectory } from '#server/infrastructure/storage/database';
import { buildApp } from './app.ts';

const port = Number(process.env.PORT ?? '3000');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

const host = process.env.HOST ?? '127.0.0.1';
const development = process.argv.includes('--api-only');
const webRoot = development ? undefined : fileURLToPath(new URL('../web/', import.meta.url));
const level = process.env.LOG_LEVEL ?? 'info';
const maintenanceMode = development && process.env.BASEBALL_MAINTENANCE === '1';
const exhibitionPitchMs = Number(process.env.EXHIBITION_PITCH_MS ?? '1500');
if (
  !Number.isSafeInteger(exhibitionPitchMs) ||
  exhibitionPitchMs < 1 ||
  exhibitionPitchMs > 60_000
) {
  throw new Error('EXHIBITION_PITCH_MS must be an integer between 1 and 60000.');
}
let stopping: Promise<void> | undefined;
const app = buildApp({
  webRoot,
  maintenanceMode,
  dataDirectory: leagueDataDirectory(),
  allowAdminBootstrap: !development && /^(127\.0\.0\.1|::1|localhost)$/.test(host),
  exhibitionPitchMs,
  leaguePacing: {
    pitchMs: configuredLeagueDuration('LEAGUE_PITCH_MS'),
    slatePauseMs: configuredLeagueDuration('LEAGUE_SLATE_PAUSE_MS'),
  },
  logger: development
    ? {
        level,
        transport: {
          target: 'pino-pretty',
          options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname', singleLine: true },
        },
      }
    : { level },
});
try {
  await app.listen({ host, port });
  app.log.info({ host, port, maintenanceMode }, 'Server listening');
  process.once('SIGTERM', () => void close());
  process.once('SIGINT', () => void close());
} catch (error) {
  app.log.error(error);
  await close();
  process.exitCode = 1;
}

function close(): Promise<void> {
  return (stopping ??= app.close());
}
