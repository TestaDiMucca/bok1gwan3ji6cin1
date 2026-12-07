import { base, de, en, en_IN, en_NG, en_US, es_MX, Faker, fr, it, pt_BR, vi } from '@faker-js/faker';
import { romanizedNames } from '#data/generation/romanized-names';
import { generatePlayerName, type PersonalNamePools } from '#helpers/generation/names';
import { pick } from '#helpers/generation/selection';
import { seededRandom, type Random } from '#helpers/random';

const locales = [
  { locale: en_US }, { locale: es_MX }, { locale: pt_BR }, { locale: fr },
  { locale: de }, { locale: it }, { locale: en_IN }, { locale: en_NG },
  { pools: romanizedNames.japanese, familyFirst: true }, { pools: romanizedNames.korean, familyFirst: true },
  { locale: vi, familyFirst: true }, { pools: romanizedNames.chinese, familyFirst: true },
];

export function rosterPlayerName(random: Random, pools?: PersonalNamePools) {
  if (pools) return generatePlayerName(pools, random);
  const source = pick(locales, random);
  // Consume the same two calls as the old first-name and surname draws.
  const seed = Math.floor(random() * 2 ** 32);
  if (source.pools) {
    const { firstName, lastName } = generatePlayerName(source.pools, seededRandom(seed));
    return { firstName, lastName, name: `${lastName} ${firstName}` };
  }
  const { locale, familyFirst } = source;
  const faker = new Faker({ locale: locale === en_US ? [en_US, en, base] : [locale, base] });
  faker.seed(seed);
  const firstName = faker.person.firstName('male');
  const lastName = faker.person.lastName('male');
  return { firstName, lastName, name: (familyFirst ? [lastName, firstName] : [firstName, lastName]).join(' ') };
}
