import type { PlayerOrigin } from '#models/birthplace';
import type { GenerationLocale } from '#models/generation-locales';
import type { LocaleWeights } from '#models/world-enrichment';
import { randomFor, pick } from './selection.ts';
import { sampleWeighted } from './weighted-pool.ts';
export interface OriginCity {
  readonly id: string;
  readonly population: number;
  readonly localeWeights: LocaleWeights;
}
export function generateOrigin(
  seed: number,
  id: string,
  cities: readonly OriginCity[],
  abroadShare: number,
  places: Record<GenerationLocale, readonly string[]>,
  retainedLocale?: string,
): PlayerOrigin {
  const candidates = cities.filter(
    (city) =>
      !retainedLocale || (city.localeWeights.weights[retainedLocale as GenerationLocale] ?? 0) > 0,
  );
  const mapped = retainedLocale
    ? candidates.length > 0
    : randomFor(seed, `${id}/origin`)() >= abroadShare;
  const city = mapped
    ? sampleWeighted(
        candidates.map((value) => ({ ...value, weight: value.population })),
        1,
        randomFor(seed, `${id}/settlement`),
      )[0]
    : undefined;
  const supported = Object.keys(places) as GenerationLocale[];
  const weights = city
    ? Object.entries(city.localeWeights.weights).map(([locale, weight]) => ({ locale, weight }))
    : supported.map((locale) => ({ locale, weight: 1 }));
  const locale =
    retainedLocale ??
    sampleWeighted(weights, 1, randomFor(seed, `${id}/locale`))[0]?.locale ??
    'en-US';
  if (city) return { locale, hometown: city.id, birthplace: { kind: 'city', cityId: city.id } };
  const pool = places[locale as GenerationLocale] ?? places['en-US'];
  return {
    locale,
    birthplace: {
      kind: 'abroad',
      locale,
      placeName: pick(pool, randomFor(seed, `${id}/foreign-place`)),
    },
  };
}
