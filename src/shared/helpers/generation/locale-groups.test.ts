import { expect, it } from 'vitest';
import { generationLocales, generationLocaleGroups } from '#models/generation-locales';
import {
  distributeLocaleGroupWeight,
  groupLocaleWeights,
  localeGroupId,
  resolveGroupedLocale,
} from './locale-groups.ts';

it('resolves grouped selections deterministically while preserving specific legacy locales', () => {
  expect(localeGroupId('es-VE')).toBe('es');
  expect(localeGroupId('yue-MO')).toBe('yue');
  expect(localeGroupId('invalid')).toBeUndefined();
  for (const locale of generationLocales)
    expect(resolveGroupedLocale(locale, 21, 'team')).toBe(locale);
  for (const group of generationLocaleGroups) {
    const resolved = Array.from({ length: 60 }, (_, index) =>
      resolveGroupedLocale(group.id, 21, `team-${index}`),
    );
    expect(new Set(resolved)).toEqual(new Set(group.locales));
    expect(resolveGroupedLocale(group.id, 21, 'team')).toBe(
      resolveGroupedLocale(group.id, 21, 'team'),
    );
  }
  expect(() => resolveGroupedLocale('invalid', 21, 'team')).toThrow();
});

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
