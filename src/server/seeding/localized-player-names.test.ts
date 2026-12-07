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
