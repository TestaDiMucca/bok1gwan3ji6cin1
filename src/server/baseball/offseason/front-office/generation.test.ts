import { describe, expect, it } from 'vitest';
import { frontOfficePolicy } from '#data/offseason/front-office-policy';
import { generateFrontOfficeQuirks, validateFrontOfficeQuirks } from './generation.ts';

describe('front-office quirk generation', () => {
  it('is stable for a team and independent across team IDs', () => {
    expect(generateFrontOfficeQuirks(91847, 'team-a')).toEqual(
      generateFrontOfficeQuirks(91847, 'team-a'),
    );
    expect(generateFrontOfficeQuirks(91847, 'team-a')).not.toEqual(
      generateFrontOfficeQuirks(91847, 'team-b'),
    );
  });

  it('rejects invalid strengths, duplicate keys, and explicit conflicts', () => {
    expect(() => validateFrontOfficeQuirks([{ key: 'stingy', strength: 0.1 }])).toThrow();
    expect(() =>
      validateFrontOfficeQuirks([
        { key: 'stingy', strength: 0.5 },
        { key: 'bigSpender', strength: 0.5 },
      ]),
    ).toThrow();
  });

  it('preserves inactive zero strengths without enforcing active conflicts', () => {
    const quirks = [
      { key: 'stingy', strength: 0 },
      { key: 'bigSpender', strength: 1 },
    ];
    expect(validateFrontOfficeQuirks(quirks)).toEqual(quirks);
  });
});

it('keeps existing quirk draws stable and generates cohesion for some clubs', () => {
  expect(generateFrontOfficeQuirks(frontOfficePolicy.seed, 'north-1')).toEqual([
    { key: 'depthFirst', strength: 0.29 },
  ]);
  const clubs = Array.from({ length: 100 }, (_, i) =>
    generateFrontOfficeQuirks(frontOfficePolicy.seed, `club-${i}`),
  );
  expect(clubs.some((quirks) => quirks.some(({ key }) => key === 'cohesion'))).toBe(true);
  expect(clubs.every((quirks) => quirks.length <= 2)).toBe(true);
});
