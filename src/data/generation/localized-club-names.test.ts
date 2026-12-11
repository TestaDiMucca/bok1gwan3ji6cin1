import { expect, it } from 'vitest';
import { clubNicknames } from './name-pools.ts';
import { generationLocales } from '#models/generation-locales';
import { localizedClubNames, localizedClubNamesFor } from './localized-club-names.ts';

it('provides unique localized nickname pools for every supported locale', () => {
  expect(Object.keys(localizedClubNames).sort()).toEqual([...generationLocales].sort());
  expect(localizedClubNames['en-US']).toEqual(clubNicknames);
  for (const [locale, names] of Object.entries(localizedClubNames)) {
    expect(new Set(names).size).toBe(names.length);
    if (locale.startsWith('en-')) continue;
    expect(names.length).toBeGreaterThanOrEqual(clubNicknames.length);
    expect(names.some((name) => clubNicknames.some((nickname) => nickname === name))).toBe(false);
  }
});

it('uses English club names for an unsupported locale', () => {
  expect(localizedClubNamesFor('unsupported')).toBe(localizedClubNames['en-US']);
});
