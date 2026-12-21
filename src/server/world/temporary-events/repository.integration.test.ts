import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import {
  cleanupExpiredTemporaryEvents,
  nightlyCleanupDelay,
  readTemporaryEvents,
  recordTemporaryEvent,
  temporaryEventLifetimeMs,
} from './repository.ts';

it('keeps only the latest active event of each type and removes expired rows', () => {
  using database = openLeagueDatabase();
  const firstTime = Date.UTC(2026, 0, 1, 0);
  const event = {
    ownerType: 'team',
    ownerId: 'team-1',
    subjectType: 'player',
    subjectId: 'player-1',
    eventType: 'roster-move',
  };
  recordTemporaryEvent(database, { ...event, metadata: { move: 'orderUp' } }, firstTime);
  recordTemporaryEvent(
    database,
    { ...event, metadata: { move: 'lineupPromotion' } },
    firstTime + 1,
  );
  recordTemporaryEvent(
    database,
    { ...event, eventType: 'other-event', metadata: { detail: 'keep' } },
    firstTime + 1,
  );

  const active = readTemporaryEvents(database, 'team', 'team-1', 'player', firstTime + 1);
  expect(active.get('player-1')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        eventType: 'roster-move',
        metadata: { move: 'lineupPromotion' },
      }),
      expect.objectContaining({ eventType: 'other-event', metadata: { detail: 'keep' } }),
    ]),
  );
  expect(
    readTemporaryEvents(
      database,
      'team',
      'team-1',
      'player',
      firstTime + 1 + temporaryEventLifetimeMs,
    ),
  ).toEqual(new Map());
  expect(cleanupExpiredTemporaryEvents(database, firstTime + 1 + temporaryEventLifetimeMs)).toBe(2);
  expect(database.prepare('SELECT count(*) AS count FROM temporary_events').get()?.count).toBe(0);
});

it('schedules cleanup for the next 02:00 UTC boundary', () => {
  expect(nightlyCleanupDelay(Date.UTC(2026, 0, 1, 1, 30))).toBe(30 * 60 * 1000);
  expect(nightlyCleanupDelay(Date.UTC(2026, 0, 1, 2, 0))).toBe(24 * 60 * 60 * 1000);
  expect(nightlyCleanupDelay(Date.UTC(2026, 0, 1, 3, 0))).toBe(23 * 60 * 60 * 1000);
});
