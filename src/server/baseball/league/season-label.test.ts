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

it('uses the opening month for monthly season labels', () => {
  expect(generateSeasonName('monthly-1', 42, 'monthly', '2027-01')).toEqual({
    name: "Jan '27 Season",
    abbreviation: 'JAN27',
  });
  expect(
    seasonLabel({
      id: 'monthly-1',
      seed: 42,
      number: 1,
      mode: 'monthly',
      openingDate: '2027-01',
    }).name,
  ).toBe("Jan '27 Season");
  expect(generateSeasonName('monthly-1', 42, 'monthly', '2027-01-08')).toEqual({
    name: "Jan '27 Season",
    abbreviation: 'JAN27',
  });
});

it('uses the opening year for real-time season labels', () => {
  expect(generateSeasonName('real-time-1', 42, 'real-time', '2026-03-15')).toEqual({
    name: '2026 season',
    abbreviation: '2026',
  });
});
