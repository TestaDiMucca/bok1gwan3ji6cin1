import { expect, it } from 'vitest';
import { selectPlayerCivicFavorites } from './player-favorites.ts';

it('selects distinct shared interests and gives niche interests more weight', () => {
  const rarities = new Map([
    ['music', 'veryCommon'],
    ['astronomy', 'rare'],
  ] as const);
  const figures = [
    { id: 'common', interests: ['music'] },
    { id: 'niche', interests: ['astronomy', 'astronomy'] },
    { id: 'other', interests: ['film'] },
  ];
  expect(selectPlayerCivicFavorites('p', [], figures, rarities, 1, 'initial')).toEqual([]);
  expect(selectPlayerCivicFavorites('p', ['film'], [], rarities, 1, 'initial')).toEqual([]);
  const selections = Array.from({ length: 200 }, (_, seed) =>
    selectPlayerCivicFavorites('p', ['music', 'astronomy'], figures, rarities, seed, 'initial'),
  );
  const count = (id: string) => selections.filter((list) => list.some((f) => f.id === id)).length;
  expect(count('niche')).toBeGreaterThan(count('common'));
  expect(selections.some((list) => !list.length)).toBe(true);
  for (const list of selections) {
    expect(new Set(list.map(({ id }) => id)).size).toBe(list.length);
    expect(list.every(({ id }) => id !== 'other')).toBe(true);
    for (const figure of list) expect(figure.affinity).toBe(figure.id === 'niche' ? 4 : 1);
  }
});

it('caps the list at four and repeats the same selection for the same cycle', () => {
  const figures = Array.from({ length: 12 }, (_, i) => ({ id: String(i), interests: ['rare'] }));
  const rarities = new Map([['rare', 'veryRare']] as const);
  const select = () => selectPlayerCivicFavorites('p', ['rare'], figures, rarities, 3, 'season');
  expect(select()).toEqual(select());
  expect(select()).toHaveLength(4);
});
