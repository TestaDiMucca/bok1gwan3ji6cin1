import { expect, it } from 'vitest';
import type { LeagueSortInfo } from '#models/league/league';
import { sortLeagueEntries } from '#helpers/league-order';

const leagues = [
  { id: 'moon-live', name: 'Moon Live', classification: 'moon', currentSlate: 15, seasonCount: 2 },
  {
    id: 'earth-live',
    name: 'Earth Live',
    classification: 'earth',
    currentSlate: 9,
    seasonCount: 2,
  },
  { id: 'sun-later', name: 'Sun Later', classification: 'sun', currentSlate: 3, seasonCount: 2 },
  { id: 'sun-zulu', name: 'Sun Zulu', classification: 'sun', currentSlate: 4, seasonCount: 2 },
  { id: 'sun-alpha', name: 'Sun Alpha', classification: 'sun', currentSlate: 4, seasonCount: 2 },
  { id: 'new-earth', name: 'New Earth', classification: 'earth', currentSlate: 1, seasonCount: 1 },
] satisfies (LeagueSortInfo & { id: string; name: string })[];

it('orders tiers, current slates and names before placing new slate-one leagues last', () => {
  expect(sortLeagueEntries(leagues).map(({ id }) => id)).toEqual([
    'sun-alpha',
    'sun-zulu',
    'sun-later',
    'earth-live',
    'moon-live',
    'new-earth',
  ]);
});
