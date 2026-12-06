import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';

const port = Number(process.env.PORT ?? '3000');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

const development = process.argv.includes('--api-only');
const webRoot = development
  ? undefined
  : fileURLToPath(new URL('../web/', import.meta.url));
const level = process.env.LOG_LEVEL ?? (development ? 'warn' : 'info');
const exhibitionPitchMs = Number(process.env.EXHIBITION_PITCH_MS ?? '1500');
if (!Number.isSafeInteger(exhibitionPitchMs) || exhibitionPitchMs < 1 || exhibitionPitchMs > 60_000) {
  throw new Error('EXHIBITION_PITCH_MS must be an integer between 1 and 60000.');
}
const app = buildApp({
  webRoot,
  exhibitionPitchMs,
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
  await app.listen({ host: process.env.HOST ?? '127.0.0.1', port });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}
