import { expect, it } from 'vitest';
import { generatePitchArsenal } from './pitch-arsenals.ts';

it('generates stable, distinct and bounded arsenals across roles', () => {
  const sizes = { starter: new Set<number>(), relief: new Set<number>() };
  for (let seed = 0; seed < 200; seed++) {
    for (const role of ['starter', 'relief'] as const) {
      const pitches = generatePitchArsenal(seed, 'player', role, { stamina: 0.2 });
      expect(generatePitchArsenal(seed, 'player', role, { stamina: 0.2 })).toEqual(pitches);
      expect(new Set(pitches.map(({ kind }) => kind)).size).toBe(pitches.length);
      expect(pitches.reduce((sum, pitch) => sum + (pitch.usage ?? 0), 0)).toBeCloseTo(1);
      for (const pitch of pitches) {
        expect(pitch.velocity).toBeGreaterThanOrEqual(45);
        expect(pitch.velocity).toBeLessThanOrEqual(105);
        expect(pitch.quality).toBeGreaterThanOrEqual(-1);
        expect(pitch.quality).toBeLessThanOrEqual(1);
      }
      sizes[role].add(pitches.length);
    }
  }
  expect(sizes.starter.has(5)).toBe(true);
  expect(sizes.relief.has(2)).toBe(true);
});

it('varies sinker-led relief mixes by throwing hand and permits secondary pitches to lead', () => {
  let leftSinkers = 0;
  let rightSinkers = 0;
  const leads = new Set<string>();
  for (let seed = 0; seed < 600; seed++) {
    const left = generatePitchArsenal(seed, 'player', 'relief', {}, 'left');
    const right = generatePitchArsenal(seed, 'player', 'relief', {}, 'right');
    const lead = (pitches: typeof left) =>
      pitches.reduce((best, pitch) => ((pitch.usage ?? 0) > (best.usage ?? 0) ? pitch : best));
    leftSinkers += Number(lead(left).kind === 'sinker');
    rightSinkers += Number(lead(right).kind === 'sinker');
    const starter = generatePitchArsenal(seed, 'player', 'starter');
    leads.add(starter.reduce((best, pitch) => (pitch.usage! > best.usage! ? pitch : best)).kind);
  }
  expect(leftSinkers).toBeGreaterThan(rightSinkers);
  expect(leads.has('slider') || leads.has('changeup')).toBe(true);
});

it('can pair a four-seamer with a sinker or cutter', () => {
  const combinations = new Set<string>();
  for (let seed = 0; seed < 600; seed++) {
    const pitches = generatePitchArsenal(seed, 'player', 'starter', {}, 'left');
    if (pitches.some(({ kind }) => kind === 'fastball')) {
      for (const { kind } of pitches) combinations.add(kind);
    }
  }
  expect(combinations.has('sinker')).toBe(true);
  expect(combinations.has('cutter')).toBe(true);
});
