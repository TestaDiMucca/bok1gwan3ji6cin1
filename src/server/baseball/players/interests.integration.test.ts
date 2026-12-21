import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { profileInterests, syncInterests } from './interests.ts';

it('allows up to four distinct player interests and rejects a fifth', () => {
  using db = openLeagueDatabase();
  syncInterests(db);
  const four = ['music', 'reading', 'film', 'cooking'];

  expect(profileInterests(db, { interests: four }, {})).toEqual(four);
  expect(() => profileInterests(db, { interests: [...four, 'walking'] }, {})).toThrow(
    'Choose up to four distinct interests.',
  );
  expect(() => profileInterests(db, { interests: ['music', 'music'] }, {})).toThrow();
});
