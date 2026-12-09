import { expect, it } from 'vitest';
import { playerSurname } from '#helpers/generation/names';
import { rosterPlayerName } from './localized-player-names.ts';

it('generates repeatable name parts in every configured locale', () => {
  for (let index = 0; index < 12; index++) {
    const generate = () => {
      const draws = [(index + 0.5) / 12, 0.1234];
      return rosterPlayerName(() => draws.shift()!);
    };
    const result = generate();
    expect(result.firstName).not.toBe('');
    expect(result.lastName).not.toBe('');
    expect(result.name).toMatch(/^[\p{Script=Latin}\p{Mark} .’'-]+$/u);
    expect(playerSurname(result)).toBe(result.lastName);
    expect(generate()).toEqual(result);
  }
  expect(playerSurname({ name: 'Lucía del Río', lastName: 'del Río' })).toBe('del Río');
  expect(playerSurname({ name: 'Eli Marín' })).toBe('Marín');
});

it('exposes explicit settlement specializations without adding draws to the legacy name stream', () => {
  for (const locale of ['fi', 'yue-HK', 'yue-MO', 'es-VE', 'es-CO', 'de', 'fr']) {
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
    expect(name.name).toMatch(/^[\p{Script=Latin}\p{Mark} .’'-]+$/u);
    if (locale.startsWith('yue')) expect(name.name).toBe(`${name.lastName} ${name.firstName}`);
  }
});
