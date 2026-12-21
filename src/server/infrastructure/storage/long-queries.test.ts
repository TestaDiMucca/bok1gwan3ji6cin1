import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { trackLongReads } from './long-queries.ts';

it('logs slow reads without values or time spent by an iterator consumer', () => {
  using db = new DatabaseSync(':memory:');
  let time = 0;
  const entries: { elapsedMs: number; queryId: string; caller: string }[] = [];
  trackLongReads(
    db,
    undefined,
    (entry) => entries.push(entry),
    4000,
    () => time,
  );
  const rows = db.prepare('SELECT ? AS value UNION ALL SELECT ?').iterate('private', 'other');
  expect(rows.next().value).toEqual({ value: 'private' });
  time = 8000;
  rows.return?.();
  expect(entries).toHaveLength(0);

  let ticks = 0;
  using slow = new DatabaseSync(':memory:');
  trackLongReads(
    slow,
    undefined,
    (entry) => entries.push(entry),
    4000,
    () => (ticks++ ? 5000 : 0),
  );
  expect(slow.prepare('SELECT ? AS value').get('private')).toEqual({ value: 'private' });
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ elapsedMs: 5000, queryId: expect.any(String) });
  expect(JSON.stringify(entries)).not.toContain('private');
});
