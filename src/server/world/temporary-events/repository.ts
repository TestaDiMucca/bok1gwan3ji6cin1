import { randomUUID } from 'node:crypto';
import type { TemporaryEvent } from '#models/temporary-event';
import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '#server/infrastructure/storage/database';

export const temporaryEventLifetimeMs = 24 * 60 * 60 * 1000;

export interface TemporaryEventInput {
  readonly ownerType: string;
  readonly ownerId: string;
  readonly subjectType: string;
  readonly subjectId: string;
  readonly eventType: string;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export function recordTemporaryEvent(
  database: DatabaseSync,
  event: TemporaryEventInput,
  now = Date.now(),
): void {
  const write = () => {
    database
      .prepare(
        `DELETE FROM temporary_events
        WHERE owner_type=? AND owner_id=? AND subject_type=? AND subject_id=? AND event_type=?`,
      )
      .run(event.ownerType, event.ownerId, event.subjectType, event.subjectId, event.eventType);
    database
      .prepare(
        `INSERT INTO temporary_events(
          id,owner_type,owner_id,subject_type,subject_id,event_type,metadata,created_at,expires_at
        ) VALUES(?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        randomUUID(),
        event.ownerType,
        event.ownerId,
        event.subjectType,
        event.subjectId,
        event.eventType,
        JSON.stringify(event.metadata),
        now,
        now + temporaryEventLifetimeMs,
      );
  };
  if (database.isTransaction) write();
  else inTransaction(database, write);
}

export function readTemporaryEvents(
  database: DatabaseSync,
  ownerType: string,
  ownerId: string,
  subjectType: string,
  now = Date.now(),
): Map<string, TemporaryEvent[]> {
  const events = new Map<string, TemporaryEvent[]>();
  const rows = database
    .prepare(
      `SELECT subject_id,event_type,metadata,created_at,expires_at FROM temporary_events
       WHERE owner_type=? AND owner_id=? AND subject_type=? AND expires_at>?
       ORDER BY created_at DESC,id DESC`,
    )
    .all(ownerType, ownerId, subjectType, now);
  for (const row of rows) {
    const subjectId = String(row.subject_id);
    const eventType = String(row.event_type);
    const items = events.get(subjectId) ?? [];
    if (items.some((event) => event.eventType === eventType)) continue;
    items.push({
      eventType,
      metadata: JSON.parse(String(row.metadata)) as Record<string, unknown>,
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
    });
    events.set(subjectId, items);
  }
  return events;
}

export function cleanupExpiredTemporaryEvents(database: DatabaseSync, now = Date.now()): number {
  return Number(
    database.prepare('DELETE FROM temporary_events WHERE expires_at<=?').run(now).changes,
  );
}

export function nightlyCleanupDelay(now = Date.now()): number {
  const next = new Date(now);
  next.setUTCHours(2, 0, 0, 0);
  if (next.getTime() <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now;
}
