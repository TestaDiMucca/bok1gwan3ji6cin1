import {
  generationLocaleGroups,
  generationLocales,
  type GenerationLocale,
} from '#models/generation-locales';
import { pick, randomFor } from './selection.ts';
import type { LocaleWeights } from '#models/world-enrichment';

export function localeGroupId(locale: string) {
  return generationLocaleGroups.find(
    (group) => group.id === locale || group.locales.some((member) => member === locale),
  )?.id;
}

export function resolveGroupedLocale(locale: string, seed: number, key: string): GenerationLocale {
  const exact = generationLocales.find((candidate) => candidate === locale);
  if (exact) return exact;
  const group = generationLocaleGroups.find((candidate) => candidate.id === locale);
  if (!group) throw new RangeError(`Unsupported generation locale: ${locale}`);
  return pick(group.locales, randomFor(seed, key));
}

export function groupLocaleWeights(weights: LocaleWeights['weights']) {
  return generationLocaleGroups.map(({ id, locales }) => ({
    id,
    locales,
    weight: locales.reduce((sum, locale) => sum + (weights[locale] ?? 0), 0),
  }));
}

export function distributeLocaleGroupWeight(
  weights: LocaleWeights['weights'],
  locales: readonly GenerationLocale[],
  groupWeight: number,
): LocaleWeights['weights'] {
  const updated = { ...weights };
  const weightPerLocale = groupWeight / locales.length;
  for (const locale of locales) updated[locale] = weightPerLocale;
  return updated;
}
