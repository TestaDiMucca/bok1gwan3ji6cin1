import type { DatabaseSync } from 'node:sqlite';
import { announceNewsOnline } from '#server/news/announcements';
import { cleanHeadlines } from '#server/news/headlines';
import { cleanupExpiredTemporaryEvents } from '#server/temporary-events/repository';
import { finishPendingPlayerRetirements } from '#server/management/players/retirement';

export function cleanupTemporaryData(
  database: DatabaseSync,
  now: number,
  announceOnline = false,
): number {
  cleanHeadlines(database, now);
  if (announceOnline) announceNewsOnline(database, now);
  finishPendingPlayerRetirements(database, now);
  return cleanupExpiredTemporaryEvents(database, now);
}
