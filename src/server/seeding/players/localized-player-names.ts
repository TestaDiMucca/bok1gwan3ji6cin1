import {
  base,
  de,
  en,
  en_IN,
  en_NG,
  en_US,
  es_MX,
  Faker,
  fr,
  it,
  pt_BR,
  vi,
} from '@faker-js/faker';
import { romanizedNames } from '#data/generation/romanized-names';
import { specializedNames } from '#data/generation/specialized-names';
import { generatePlayerName, type PersonalNamePools } from '#helpers/generation/names';
import { pick } from '#helpers/generation/selection';
import { seededRandom, type Random } from '#helpers/random';
import { generationLocales } from '#models/generation-locales';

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

export function rosterPlayerName(
  random: Random,
  pools?: PersonalNamePools,
  localeKey?: string,
  expanded = false,
) {
  if (pools) return generatePlayerName(pools, random);
  const fallback = pick(locales, random);
  const index = generationLocales.findIndex((key) => key === localeKey);
  const source = locales[index] ?? fallback;
  const chosenLocale = generationLocales[locales.indexOf(source)];
  // Consume the same two calls as the old first-name and surname draws.
  const seed = Math.floor(random() * 2 ** 32);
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
  const { locale, familyFirst } = source;
  const faker = new Faker({ locale: locale === en_US ? [en_US, en, base] : [locale, base] });
  faker.seed(seed);
  const firstName = faker.person.firstName('male');
  const lastName = faker.person.lastName('male');
  return {
    firstName,
    lastName,
    locale: chosenLocale,
    name: (familyFirst ? [lastName, firstName] : [firstName, lastName]).join(' '),
  };
}
