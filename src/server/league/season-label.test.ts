import { expect, it } from 'vitest';
import { generateSeasonName, seasonLabel } from './season-label.ts';

it('generates repeatable names and abbreviations from a season’s identity', () => {
  const input = { id: 'continental-1', seed: 2000, number: 1 };
  const label = seasonLabel(input);
  expect(label).toEqual({ number: 1, ...generateSeasonName(input.id, input.seed) });
  expect(label.name).toMatch(/^\w+ \w+ Series$/);
  expect(label.abbreviation).toBe(
    label.name
      .split(' ')
      .map((word) => word[0])
      .join(''),
  );
  expect(seasonLabel({ ...input, id: 'coastal-1' })).not.toEqual(label);
});

it('uses a stored name and abbreviation ahead of generated defaults', () => {
  expect(
    seasonLabel({
      id: 'continental-1',
      seed: 2000,
      number: 1,
      displayName: 'Bright Gate Series',
      abbreviation: 'BGS',
    }),
  ).toEqual({ number: 1, name: 'Bright Gate Series', abbreviation: 'BGS' });
});
