import type { DatabaseSync } from 'node:sqlite';
import { announceNewsOnline } from '#server/world/news/announcements';
import { cleanHeadlines } from '#server/world/news/headlines';
import { cleanupExpiredTemporaryEvents } from '#server/world/temporary-events/repository';
import { finishPendingPlayerRetirements } from '#server/application/management/players/retirement';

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
