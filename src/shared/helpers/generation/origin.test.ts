import { expect, it } from 'vitest';
import { generationLocales, type GenerationLocale } from '#models/generation-locales';
import { foreignPlaces } from '#data/generation/foreign-places';
import { generateRoster } from '#server/world/seeding/players/roster';
import { generateOrigin } from './origin.ts';
const weights = (locale: GenerationLocale) => ({
  version: 1 as const,
  weights: Object.fromEntries(
    generationLocales.map((key) => [key, key === locale ? 1 : 0]),
  ) as Record<GenerationLocale, number>,
});
const cities = [
  { id: 'large', population: 90000, localeWeights: weights('fi') },
  { id: 'small', population: 10000, localeWeights: weights('yue-HK') },
];
it('uses separate repeatable origin, population, and locale draws with explicit abroad boundaries', () => {
  let mapped = 0,
    large = 0;
  for (let index = 0; index < 1000; index++) {
    const result = generateOrigin(81, `p-${index}`, cities, 0.3, foreignPlaces);
    expect(result).toEqual(generateOrigin(81, `p-${index}`, cities, 0.3, foreignPlaces));
    if (result.birthplace.kind === 'city') {
      mapped++;
      if (result.hometown === 'large') {
        large++;
        expect(result.locale).toBe('fi');
      } else expect(result.locale).toBe('yue-HK');
    } else
      expect(foreignPlaces[result.locale as GenerationLocale]).toContain(
        result.birthplace.placeName,
      );
  }
  expect(mapped).toBeGreaterThan(650);
  expect(mapped).toBeLessThan(750);
  expect(large / mapped).toBeGreaterThan(0.85);
  expect(large / mapped).toBeLessThan(0.95);
  expect(generateOrigin(1, 'mapped', cities, 0, foreignPlaces).birthplace.kind).toBe('city');
  expect(generateOrigin(1, 'abroad', cities, 1, foreignPlaces).birthplace.kind).toBe('abroad');
  expect(generateOrigin(1, 'empty', [], 0, foreignPlaces).birthplace.kind).toBe('abroad');
  expect(generateOrigin(1, 'legacy', cities, 0.3, foreignPlaces, 'fr').birthplace).toMatchObject({
    kind: 'abroad',
    locale: 'fr',
  });
});
it('changes origin-sensitive identity without consuming baseball or interest random streams', () => {
  const old = generateRoster({ teamId: 'club', seed: 81, style: 'balanced' });
  const next = generateRoster({
    teamId: 'club',
    seed: 81,
    style: 'balanced',
    originFor: (id) => generateOrigin(81, id, cities, 0, foreignPlaces),
  });
  const strip = (value: object) => {
    const result = { ...value } as Record<string, unknown>;
    for (const key of ['name', 'firstName', 'lastName', 'locale', 'birthplace', 'hometown'])
      delete result[key];
    return result;
  };
  for (const key of ['lineup', 'rotation', 'bench', 'bullpen'] as const) {
    expect(next[key].map(strip)).toEqual(old[key].map(strip));
    expect(next[key].every((player) => player.birthplace?.kind === 'city')).toBe(true);
  }
});
