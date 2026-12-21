import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { playerBiography } from './projection.ts';

it('projects city, legacy and abroad origins with readable interests', () => {
  using db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE world_cities(id TEXT PRIMARY KEY,name TEXT);
    CREATE TABLE world_interests(id TEXT PRIMARY KEY,name TEXT);
    INSERT INTO world_cities VALUES('city','Harbor');
    INSERT INTO world_interests VALUES('music','Music');`);
  const player = { id: 'p', name: 'Player', interests: ['music', 'unknown'] };
  expect(
    playerBiography(db, { ...player, birthplace: { kind: 'city', cityId: 'city' } }),
  ).toMatchObject({ hometown: 'Harbor', hometownId: 'city', interests: ['Music', 'unknown'] });
  expect(playerBiography(db, { ...player, hometown: 'city' })).toMatchObject({
    hometown: 'Harbor',
    hometownId: 'city',
  });
  expect(playerBiography(db, { ...player, hometown: 'missing' }).hometownId).toBeUndefined();
  expect(
    playerBiography(db, {
      ...player,
      birthplace: { kind: 'abroad', placeName: 'Port', locale: 'pt' },
    }),
  ).toMatchObject({ hometown: 'Port', hometownId: undefined });
});
