import { expect, it, vi } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { readPlayerDirectory, readWorldPlayer } from './directory.ts';

it('keeps directory work indexed and page-bounded as hidden farm rows grow', () => {
  using db = openLeagueDatabase();
  const insert = db.prepare(
    "INSERT INTO players(id,role,player,retired,public_known) VALUES(?,'batter',?,0,?)",
  );
  for (let index = 0; index < 1000; index++) {
    const id = `known-fixture-${String(index).padStart(4, '0')}`;
    insert.run(
      id,
      JSON.stringify({
        id,
        name: `Known User ${index}`,
        firstName: 'Known',
        lastName: 'Query',
        position: 'SS',
        fixture: 'known',
      }),
      1,
    );
  }

  const plan = db
    .prepare(
      `EXPLAIN QUERY PLAN SELECT p.id,p.player FROM players p
       LEFT JOIN player_memberships m ON m.player_id=p.id AND m.ended_at IS NULL
       WHERE p.public_known=1 AND p.surname_initial=? ORDER BY p.surname_sort,p.id LIMIT 49 OFFSET ?`,
    )
    .all('Q', 0)
    .map(({ detail }) => String(detail))
    .join(' ');
  expect(plan).toContain('players_known_initial_surname');

  const parse = vi.spyOn(JSON, 'parse');
  let insertedHidden = 0;
  let expectedPage: string[] | undefined;
  try {
    for (const target of [0, 10_000, 100_000]) {
      while (insertedHidden < target) {
        const id = `hidden-fixture-${String(insertedHidden).padStart(6, '0')}`;
        insert.run(
          id,
          JSON.stringify({
            id,
            name: `Hidden User ${insertedHidden}`,
            firstName: 'Hidden',
            lastName: 'Query',
            position: 'SS',
            fixture: 'hidden',
          }),
          0,
        );
        insertedHidden++;
      }
      const callsBefore = parse.mock.calls.length;
      const first = readPlayerDirectory(db, 'Q', 1);
      const profileParses = parse.mock.calls
        .slice(callsBefore)
        .filter(([value]) => typeof value === 'string' && value.includes('"fixture":"known"'));
      expect(first.entries).toHaveLength(48);
      expect(first.entries.every(({ id }) => id.startsWith('known-fixture-'))).toBe(true);
      expect(profileParses).toHaveLength(48);
      expect(
        parse.mock.calls
          .slice(callsBefore)
          .some(([value]) => typeof value === 'string' && value.includes('"fixture":"hidden"')),
      ).toBe(false);
      const second = readPlayerDirectory(db, 'Q', 2);
      expect(second.entries).toHaveLength(48);
      expect(second.entries.some(({ id }) => first.entries.some((entry) => entry.id === id))).toBe(
        false,
      );
      const ids = first.entries.map(({ id }) => id);
      if (expectedPage) expect(ids).toEqual(expectedPage);
      expectedPage = ids;
    }
  } finally {
    parse.mockRestore();
  }

  expect(readWorldPlayer(db, 'hidden-fixture-000000')).toBeUndefined();
});
