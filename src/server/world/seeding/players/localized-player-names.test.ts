import { expect, it } from 'vitest';
import { playerSurname } from '#helpers/generation/names';
import { generationLocales } from '#models/generation-locales';
import { rosterPlayerName } from './localized-player-names.ts';
import { romanizedNames } from '#data/generation/romanized-names';
import { specializedNames } from '#data/generation/specialized-names';

it('combines American given names with surnames from romanized pools', () => {
  const surnames = new Set(
    [...Object.values(romanizedNames), ...Object.values(specializedNames)].flatMap(
      (pool) => pool.lastNames,
    ),
  );
  for (const sex of ['male', 'female'] as const) {
    const names = Array.from({ length: 40 }, (_, index) => {
      const draws = [0.2, (index + 0.5) / 40];
      return rosterPlayerName(() => draws.shift()!, undefined, 'en-US-intl', true, sex);
    });
    expect(names.every((name) => 'locale' in name && name.locale === 'en-US-intl')).toBe(true);
    expect(names.every((name) => /^[\p{Script=Latin}\p{Mark} .’'-]+$/u.test(name.lastName))).toBe(
      true,
    );
    expect(names.some((name) => surnames.has(name.lastName))).toBe(true);
    expect(new Set(names.map((name) => name.lastName)).size).toBeGreaterThan(5);
    const usDraws = [0.2, 19.5 / 40];
    const us = rosterPlayerName(() => usDraws.shift()!, undefined, 'en-US', true, sex);
    expect(names[19].firstName).toBe(us.firstName);
  }
});

it('generates repeatable name parts in every configured locale', () => {
  for (const [index, locale] of generationLocales.entries()) {
    const generate = () => {
      const draws = [(index + 0.5) / generationLocales.length, 0.1234];
      return rosterPlayerName(() => draws.shift()!, undefined, locale);
    };
    const result = generate();
    expect(result).toHaveProperty('locale', locale);
    expect(result.firstName).not.toBe('');
    expect(result.lastName).not.toBe('');
    expect(result.name).toMatch(/^[\p{Script=Latin}\p{Script=Cyrillic}\p{Mark} .’'-]+$/u);
    expect(playerSurname(result)).toBe(result.lastName);
    expect(generate()).toEqual(result);
    if (locale === 'ru') {
      expect(result.name).toMatch(/^[\p{Script=Latin}\p{Mark} .’'-]+$/u);
      expect(result.name).toBe(`${result.firstName} ${result.lastName}`);
    }
  }
  expect(playerSurname({ name: 'Lucía del Río', lastName: 'del Río' })).toBe('del Río');
  expect(playerSurname({ name: 'Eli Marín' })).toBe('Marín');
});

it('exposes explicit settlement specializations without adding draws to the legacy name stream', () => {
  for (const locale of ['fi', 'yue-HK', 'yue-MO', 'es-VE', 'es-CO', 'de', 'fr', 'ru']) {
    let calls = 0;
    const name = rosterPlayerName(
      () => {
        calls++;
        return 0.1234;
      },
      undefined,
      locale,
      true,
    );
    expect(calls).toBe(2);
    expect(name).toMatchObject({ locale });
    expect(name.firstName).not.toBe('');
    expect(name.lastName).not.toBe('');
    expect(name.name).toMatch(/^[\p{Script=Latin}\p{Script=Cyrillic}\p{Mark} .’'-]+$/u);
    if (locale.startsWith('yue')) expect(name.name).toBe(`${name.lastName} ${name.firstName}`);
    if (locale === 'ru') expect(name.name).toMatch(/^[\p{Script=Latin}\p{Mark} .’'-]+$/u);
  }
});

it('uses romanized female names and preserves family order in each supported pool', () => {
  for (const locale of ['ja', 'ko', 'zh', 'ru', 'yue-HK', 'yue-MO']) {
    const names = Array.from({ length: 30 }, (_, index) =>
      rosterPlayerName(() => (index + 0.5) / 30, undefined, locale, true, 'female'),
    );
    expect(new Set(names.map(({ firstName }) => firstName)).size).toBeGreaterThan(5);
    for (const name of names) {
      expect(name).toHaveProperty('locale', locale);
      expect(name.name).toMatch(/^[\p{Script=Latin}\p{Mark} .’'-]+$/u);
      expect(name.name).toBe(
        locale === 'ru'
          ? `${name.firstName} ${name.lastName}`
          : `${name.lastName} ${name.firstName}`,
      );
    }
  }
});

it('generates repeatable female names across all supported locales', () => {
  for (const locale of generationLocales) {
    const generate = () => rosterPlayerName(() => 0.37, undefined, locale, true, 'female');
    const name = generate();
    expect(name).toHaveProperty('locale', locale);
    expect(name.name).toMatch(/^[\p{Script=Latin}\p{Mark} .’'-]+$/u);
    expect(generate()).toEqual(name);
  }
});
