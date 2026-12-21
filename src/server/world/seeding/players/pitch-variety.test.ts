import { expect, it } from 'vitest';
import { seededRandom } from '#helpers/random';
import { generateRepertoire } from './roster.ts';

it('adds each pitch in its own range without changing other generation draws', () => {
  for (const [draw, kind] of [
    [0.1, 'sinker'],
    [0.25, 'cutter'],
    [0.32, 'sweeper'],
    [0.35525, 'eephus'],
  ] as const) {
    const random = seededRandom(17);
    const control = seededRandom(17);
    const pitches = generateRepertoire(random, () => draw);
    const original = generateRepertoire(control);
    expect(pitches[0]).toEqual(original[0]);
    expect(random()).toBe(control());
    expect(pitches.some((pitch) => pitch.kind === kind)).toBe(true);
    expect(pitches.slice(1).every((pitch) => pitch.velocity < pitches[0].velocity)).toBe(true);
    expect(new Set(pitches.map(({ kind }) => kind)).size).toBe(pitches.length);
  }
  expect(generateRepertoire(seededRandom(17), () => 0.9)).toEqual(
    generateRepertoire(seededRandom(17)),
  );
});
