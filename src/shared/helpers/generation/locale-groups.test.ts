import { expect, it } from 'vitest';
import { generationLocales, generationLocaleGroups } from '#models/generation-locales';
import { distributeLocaleGroupWeight, groupLocaleWeights } from './locale-groups.ts';

it('groups related locales and distributes each edited group weight evenly', () => {
  const weights = Object.fromEntries(generationLocales.map((locale) => [locale, 1])) as Record<
    (typeof generationLocales)[number],
    number
  >;
  const spanish = groupLocaleWeights(weights).find(({ id }) => id === 'es');
  expect(spanish?.weight).toBe(3);

  const updated = distributeLocaleGroupWeight(weights, spanish!.locales, 6);
  expect(spanish!.locales.map((locale) => updated[locale])).toEqual([2, 2, 2]);
  expect(updated['en-US']).toBe(1);
});

it('assigns every generation locale to exactly one slider group', () => {
  const groupedLocales = generationLocaleGroups.flatMap(({ locales }) => locales);
  expect([...groupedLocales].sort()).toEqual([...generationLocales].sort());
});
