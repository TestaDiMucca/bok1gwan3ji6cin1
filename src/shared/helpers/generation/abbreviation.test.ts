import { describe, expect, it } from 'vitest';
import { abbreviationCandidates, pickAbbreviation } from './abbreviation.ts';

describe('club abbreviations', () => {
  it('builds 3–4 letter candidates from consonants and initials', () => {
    expect(abbreviationCandidates('Alder Bay Foxes')[0]).toBe('ABF');
    expect(abbreviationCandidates('Bellhaven Gulls')[0]).toBe('BLH');
    expect(
      abbreviationCandidates('Bellhaven Gulls').every((value: string) =>
        /^[A-Z]{3,4}$/.test(value),
      ),
    ).toBe(true);
  });

  it('skips taken abbreviations and falls back when none can be generated', () => {
    const taken = new Set(['BLH']);
    expect(pickAbbreviation('Bellhaven Gulls', (value: string) => taken.has(value), 'T1')).not.toBe(
      'BLH',
    );
    expect(pickAbbreviation('Ox', () => false, 'T1')).toBe('T1');
  });
});
