import { expect, it } from 'vitest';
import { playerSurname } from '#helpers/generation/names';
import { generationLocales } from '#models/generation-locales';
import { rosterPlayerName } from './localized-player-names.ts';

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
