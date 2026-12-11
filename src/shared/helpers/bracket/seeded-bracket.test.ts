import { describe, expect, it } from 'vitest';
import { bracketSizes, buildSeededBracket, type BracketSource } from './seeded-bracket.ts';

const label = (source: BracketSource<string>) =>
  source.kind === 'entry' ? source.entry : `W:${source.of}`;

describe('seeded bracket', () => {
  it.each(bracketSizes)('builds %i entries into rounds that halve down to one final', (size) => {
    const entries = Array.from({ length: size }, (_, index) => `s${index + 1}`);
    const rounds = buildSeededBracket(entries);
    expect(rounds.map((round) => round.length)).toEqual(
      Array.from({ length: Math.log2(size) }, (_, index) => size / 2 ** (index + 1)),
    );
    expect(rounds.at(-1)?.[0].id).toBe('final');
    const first = rounds[0].flatMap(({ higher, lower }) => [higher, lower]);
    expect(first.map(label).sort()).toEqual([...entries].sort());
    for (const { higher, lower } of rounds[0])
      if (higher.kind === 'entry' && lower.kind === 'entry') {
        expect(higher.seed + lower.seed).toBe(size + 1);
        expect(higher.seed).toBeLessThan(lower.seed);
      }
  });

  it('pairs high seeds with low seeds and keeps the top two seeds apart until the final', () => {
    const rounds = buildSeededBracket(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
    expect(rounds[0].map(({ higher, lower }) => [label(higher), label(lower)])).toEqual([
      ['s1', 's8'],
      ['s4', 's5'],
      ['s2', 's7'],
      ['s3', 's6'],
    ]);
    expect(rounds[1].map(({ id, higher, lower }) => [id, label(higher), label(lower)])).toEqual([
      ['semifinal-1', 'W:quarterfinal-1', 'W:quarterfinal-2'],
      ['semifinal-2', 'W:quarterfinal-3', 'W:quarterfinal-4'],
    ]);
  });

  it('keeps four-entry series names stable', () => {
    const rounds = buildSeededBracket(['a', 'b', 'c', 'd']);
    expect(rounds.flat().map(({ id }) => id)).toEqual(['semifinal-1', 'semifinal-2', 'final']);
    expect(label(rounds[0][1].higher)).toBe('b');
  });

  it('rejects unsupported entry counts', () => {
    expect(() => buildSeededBracket(['a', 'b', 'c'])).toThrow();
    expect(() => buildSeededBracket([])).toThrow();
  });
});
