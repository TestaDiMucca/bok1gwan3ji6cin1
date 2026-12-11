import { generationLocaleGroups, type GenerationLocale } from '#models/generation-locales';
import type { LocaleWeights } from '#models/world-enrichment';

export function groupLocaleWeights(weights: LocaleWeights['weights']) {
  return generationLocaleGroups.map(({ id, locales }) => ({
    id,
    locales,
    weight: locales.reduce((sum, locale) => sum + weights[locale], 0),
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
