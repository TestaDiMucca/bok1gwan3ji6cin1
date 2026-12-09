import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/storage/database';
import { initializeLeague } from '#server/league/repository';
import { readPlayerCard, readPlayerDirectory, readWorldPlayer } from './directory.ts';

it('browses signed, unsigned and retired people by surname with stable paginated world links', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const signed = String(db.prepare('SELECT id FROM players ORDER BY id LIMIT 1').get()!.id);
  db.prepare(
    "UPDATE players SET player=json_set(player,'$.name','Zoe Álvarez','$.firstName','Zoe','$.lastName','Álvarez') WHERE id=?",
  ).run(signed);
  const insert = db.prepare("INSERT INTO players(id,role,player,retired) VALUES(?,'batter',?,?)");
  for (let i = 0; i < 51; i++)
    insert.run(
      `world-${i}`,
      JSON.stringify({
        id: `world-${i}`,
        name: `First Alpha ${i}`,
        lastName: `Alpha ${i}`,
        position: 'SS',
        secondaryPositions: ['2B'],
        twoWay: { role: 'pitcher' },
        traits: { strength: 0.7 },
      }),
      i === 0 ? 1 : 0,
    );
  insert.run(
    'korean',
    JSON.stringify({
      id: 'korean',
      name: '김 민수',
      firstName: '민수',
      lastName: '김',
      position: 'C',
    }),
    0,
  );
  const first = readPlayerDirectory(db, 'A', 1);
  expect(first.entries).toHaveLength(48);
  expect(first.hasNext).toBe(true);
  expect(first.entries.some(({ id }) => id === 'world-0')).toBe(true);
  const second = readPlayerDirectory(db, 'A', 2);
  expect(second.entries.length).toBeGreaterThan(0);
  expect(second.entries.some(({ id }) => first.entries.some((player) => player.id === id))).toBe(
    false,
  );
  expect([...first.entries, ...second.entries].some(({ id }) => id === signed)).toBe(true);
  const allFirst = readPlayerDirectory(db, 'all', 1);
  const allSecond = readPlayerDirectory(db, 'all', 2);
  expect(allFirst).toMatchObject({ letter: 'all', entries: expect.any(Array), hasNext: true });
  expect(allFirst.entries).toHaveLength(48);
  expect(
    allSecond.entries.some(({ id }) => allFirst.entries.some((player) => player.id === id)),
  ).toBe(false);
  expect(readPlayerDirectory(db, 'K', 1).entries).toContainEqual(
    expect.objectContaining({ id: 'korean', name: 'Kim Minsu' }),
  );
  expect(readPlayerCard(db, signed)?.team).toMatchObject({
    id: expect.any(String),
    league: { id: 'continental', name: expect.any(String) },
  });
  expect(readPlayerCard(db, 'world-0')).toMatchObject({
    retired: true,
    positions: ['SS', '2B', 'P'],
  });
  expect(readWorldPlayer(db, 'world-1')).toMatchObject({
    id: 'world-1',
    traits: { strength: 0.7 },
    biography: {},
  });
  expect(readWorldPlayer(db, 'missing')).toBeUndefined();
});
