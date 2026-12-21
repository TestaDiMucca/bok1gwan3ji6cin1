import { expect, it } from 'vitest';
import { defaultLeagueRules } from '#data/generation/league-defaults';
import { parseLeagueRules } from './rules.ts';

it('validates defensive positioning limits for every league tier', () => {
  expect(
    parseLeagueRules({ ...defaultLeagueRules, defensiveAlignment: 'standard' }, 'sun')
      .defensiveAlignment,
  ).toBe('standard');
  expect(
    parseLeagueRules({ ...defaultLeagueRules, defensiveAlignment: 'small-shifts' }, 'moon')
      .defensiveAlignment,
  ).toBe('small-shifts');
  expect(() =>
    parseLeagueRules({ ...defaultLeagueRules, defensiveAlignment: 'unrestricted' }, 'earth'),
  ).toThrow();
});

it('defaults the All-Star game off and validates the opt-in', () => {
  expect(parseLeagueRules(defaultLeagueRules, 'sun').allStarGame).toBeUndefined();
  expect(parseLeagueRules({ ...defaultLeagueRules, allStarGame: true }, 'sun').allStarGame).toBe(
    true,
  );
  expect(() => parseLeagueRules({ ...defaultLeagueRules, allStarGame: 'true' }, 'sun')).toThrow();
});

it('keeps missing Moon settings at nine innings with mercy disabled', () => {
  const rules = parseLeagueRules(defaultLeagueRules, 'moon');
  expect(rules.regulationInnings).toBe(9);
  expect(rules).not.toHaveProperty('mercyRule');
});

it('accepts bounded Moon regulation and mercy settings', () => {
  expect(
    parseLeagueRules(
      {
        ...defaultLeagueRules,
        regulationInnings: 7,
        mercyRule: { runsAhead: 10, afterInning: 5, postseason: false },
      },
      'moon',
    ),
  ).toMatchObject({
    regulationInnings: 7,
    mercyRule: { runsAhead: 10, afterInning: 5, postseason: false },
  });
});

it.each(['sun', 'earth'] as const)(
  'rejects Moon-only settings for %s leagues',
  (classification) => {
    expect(() =>
      parseLeagueRules({ ...defaultLeagueRules, regulationInnings: 7 }, classification),
    ).toThrow();
    expect(() =>
      parseLeagueRules(
        {
          ...defaultLeagueRules,
          mercyRule: { runsAhead: 10, afterInning: 7, postseason: false },
        },
        classification,
      ),
    ).toThrow();
  },
);

it('rejects invalid margin and inning boundaries', () => {
  for (const mercyRule of [
    { runsAhead: 0, afterInning: 7, postseason: false },
    { runsAhead: 10, afterInning: 10, postseason: false },
    { runsAhead: 10, afterInning: 7, postseason: 'false' },
  ])
    expect(() => parseLeagueRules({ ...defaultLeagueRules, mercyRule }, 'moon')).toThrow();
});

it('accepts general DH only with DH and continuous order only without either DH mode', () => {
  expect(
    parseLeagueRules(
      { ...defaultLeagueRules, designatedHitter: true, generalDesignatedHitter: true },
      'moon',
    ).generalDesignatedHitter,
  ).toBe(true);
  expect(
    parseLeagueRules(
      { ...defaultLeagueRules, designatedHitter: false, continuousBattingOrder: true },
      'moon',
    ).continuousBattingOrder,
  ).toBe(true);

  expect(() =>
    parseLeagueRules(
      { ...defaultLeagueRules, designatedHitter: false, generalDesignatedHitter: true },
      'moon',
    ),
  ).toThrow(/require the designated hitter/);
  expect(() =>
    parseLeagueRules(
      {
        ...defaultLeagueRules,
        designatedHitter: true,
        generalDesignatedHitter: true,
        continuousBattingOrder: true,
      },
      'moon',
    ),
  ).toThrow(/cannot be combined/);
  expect(() =>
    parseLeagueRules(
      { ...defaultLeagueRules, designatedHitter: true, continuousBattingOrder: true },
      'moon',
    ),
  ).toThrow(/cannot be combined/);
});
