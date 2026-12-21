import {
  base,
  de,
  en,
  en_IN,
  en_NG,
  en_US,
  es_MX,
  Faker,
  fi,
  fr,
  it,
  ja,
  ko,
  pt_BR,
  ru,
  vi,
  zh_CN,
  zh_TW,
  type LocaleDefinition,
} from '@faker-js/faker';
import { romanizedFemaleNames } from '#data/generation/romanized-female-names';
import { romanizedNames } from '#data/generation/romanized-names';
import { specializedNames } from '#data/generation/specialized-names';
import { generatePlayerName, type PersonalNamePools } from '#helpers/generation/names';
import { pick } from '#helpers/generation/selection';
import { seededRandom, type Random } from '#helpers/random';
import { generationLocales, type GenerationLocale } from '#models/generation-locales';

const locales = [
  { locale: en_US },
  { locale: es_MX },
  { locale: pt_BR },
  { locale: fr },
  { locale: de },
  { locale: it },
  { locale: en_IN },
  { locale: en_NG },
  { pools: romanizedNames.japanese, familyFirst: true },
  { pools: romanizedNames.korean, familyFirst: true },
  { locale: vi, familyFirst: true },
  { pools: romanizedNames.chinese, familyFirst: true },
  { pools: romanizedNames.russian, familyFirst: false },
];

const additionalFemaleLocales: Partial<
  Record<string, { locale: LocaleDefinition; familyFirst?: boolean }>
> = {
  ja: { locale: ja, familyFirst: true },
  ko: { locale: ko, familyFirst: true },
  zh: { locale: zh_CN, familyFirst: true },
  ru: { locale: ru },
  fi: { locale: fi },
  'yue-HK': { locale: zh_TW, familyFirst: true },
  'yue-MO': { locale: zh_TW, familyFirst: true },
  'es-VE': { locale: es_MX },
  'es-CO': { locale: es_MX },
};

function internationalUsName(
  seed: number,
  sex: 'male' | 'female',
): { firstName: string; lastName: string; locale: 'en-US-intl'; name: string } {
  const firstName = fakerName(seed, { locale: en_US }, 'en-US-intl', sex).firstName;
  const random = seededRandom(seed);
  const locale = pick(
    generationLocales.filter((key) => key !== 'en-US' && key !== 'en-US-intl'),
    random,
  );
  const lastName = rosterPlayerName(random, undefined, locale, true, sex).lastName;
  return { firstName, lastName, locale: 'en-US-intl' as const, name: `${firstName} ${lastName}` };
}

function fakerName(
  seed: number,
  source: { locale: LocaleDefinition; familyFirst?: boolean },
  localeKey: GenerationLocale,
  sex: 'male' | 'female',
) {
  const { locale, familyFirst } = source;
  const fallback = sex === 'female' || locale === en_US ? [en_US, en, base] : [base];
  const faker = new Faker({ locale: locale === en_US ? fallback : [locale, ...fallback] });
  faker.seed(seed);
  const firstName = faker.person.firstName(sex);
  const lastName = faker.person.lastName(sex);
  return {
    firstName,
    lastName,
    locale: localeKey,
    name: (familyFirst ? [lastName, firstName] : [firstName, lastName]).join(' '),
  };
}

export function rosterPlayerName(
  random: Random,
  pools?: PersonalNamePools,
  localeKey?: string,
  expanded = false,
  sex: 'male' | 'female' = 'male',
) {
  if (pools) return generatePlayerName(pools, random);
  const fallback = pick(locales, random);
  const index = generationLocales.findIndex((key) => key === localeKey);
  const source = locales[index] ?? fallback;
  const chosenLocale = generationLocales[locales.indexOf(source)];
  // Consume the same two calls as the old first-name and surname draws.
  const seed = Math.floor(random() * 2 ** 32);
  if (localeKey === 'en-US-intl') return internationalUsName(seed, sex);
  const romanized = sex === 'female' && localeKey ? romanizedFemaleNames[localeKey] : undefined;
  if (romanized && localeKey) return romanizedFemaleName(seed, localeKey, romanized);
  if (sex === 'female') {
    const known = generationLocales[index];
    const local = femaleLocale(known, index);
    return local?.locale
      ? fakerName(seed, { locale: local.locale, familyFirst: local.familyFirst }, known, sex)
      : fakerName(seed, { locale: en_US }, 'en-US', sex);
  }
  const specialization =
    localeKey && (expanded || index >= locales.length) ? specializedNames[localeKey] : undefined;
  if (specialization) {
    const { firstName, lastName } = generatePlayerName(specialization, seededRandom(seed));
    return {
      firstName,
      lastName,
      locale: localeKey,
      name: (specialization.familyFirst ? [lastName, firstName] : [firstName, lastName]).join(' '),
    };
  }
  if (source.pools) {
    const { firstName, lastName } = generatePlayerName(source.pools, seededRandom(seed));
    const name =
      source.familyFirst === false ? `${firstName} ${lastName}` : `${lastName} ${firstName}`;
    return { firstName, lastName, locale: chosenLocale, name };
  }
  return fakerName(
    seed,
    { locale: source.locale, familyFirst: source.familyFirst },
    chosenLocale,
    sex,
  );
}

function romanizedFemaleName(
  seed: number,
  locale: string,
  pool: (typeof romanizedFemaleNames)[string],
) {
  const { firstName, lastName } = generatePlayerName(pool, seededRandom(seed));
  return {
    firstName,
    lastName,
    locale,
    name: pool.familyFirst ? `${lastName} ${firstName}` : `${firstName} ${lastName}`,
  };
}

function femaleLocale(locale: string, index: number) {
  return additionalFemaleLocales[locale] ?? locales[index];
}
