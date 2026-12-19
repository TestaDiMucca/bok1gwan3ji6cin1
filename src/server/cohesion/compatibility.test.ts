import { expect, it } from 'vitest';
import type { CohesionPerson } from './compatibility.ts';
import { cohesionFit, rosterCohesion } from './compatibility.ts';
import { progressModifiers } from '#simulation/differentiation/runtime';

const person = (id: string, extra: Partial<CohesionPerson> = {}): CohesionPerson => ({
  id,
  ...extra,
});
const quirk = (key: 'hothead' | 'jealousy' | 'leader' | 'lockerRoomCoach', strength = 1) => [
  { key, strength },
];
const sample = (production: number, expected: number, opportunities = 40) => ({
  production,
  expected,
  opportunities,
});

it('uses unique teammates, shared interests and symmetric Hothead friction', () => {
  const a = person('a', { interests: ['music', 'art', 'art'], quirks: quirk('hothead') });
  const b = person('b', { interests: ['art'], quirks: quirk('hothead', 0.5) });
  expect(cohesionFit(a, [a, b, b])).toMatchObject({ interests: 0.125, hothead: -0.125, fit: 0 });
  expect(cohesionFit(b, [a]).hothead).toBe(-0.125);
  expect(cohesionFit(a, [a])).toEqual({
    interests: 0,
    hothead: 0,
    jealousy: 0,
    leadership: 0,
    fit: 0,
  });
  expect(rosterCohesion([a, b, b]).band).toBe('mixed');
  expect(
    rosterCohesion([
      person('x', { quirks: quirk('hothead') }),
      person('y', { quirks: quirk('hothead') }),
    ]).band,
  ).toBe('strained');
  expect(
    rosterCohesion([person('x', { interests: ['art'] }), person('y', { interests: ['art'] })]).band,
  ).toBe('supportive');
});

it('centers roles, requires evidence and applies jealousy once with saturated other leadership', () => {
  const a = person('a', { quirks: quirk('jealousy'), sample: sample(0.3, 0.32) });
  const b = person('b', { quirks: quirk('leader', 0.8), sample: sample(0.72, 0.68) });
  const c = person('c', { quirks: quirk('lockerRoomCoach'), sample: sample(0.4, 0.32) });
  expect(cohesionFit(a, [a, b, c])).toMatchObject({ jealousy: -0.25, leadership: 0.15 });
  expect(cohesionFit(a, [person('b', { sample: sample(0.9, 0.1, 19) })]).jealousy).toBe(0);
  expect(cohesionFit(a, [person('b', { sample: sample(0.6, 0.68) })]).jealousy).toBe(0);
  expect(cohesionFit(c, [c, b]).leadership).toBeCloseTo(0.12);
  expect(cohesionFit(c, [c]).leadership).toBe(0);
});

it('bounds cold recovery without reviving expired effects or changing other modifiers', () => {
  const cold = { kind: 'cold' as const, magnitude: 0.1, remainingInnings: 20 };
  const hot = { ...cold, kind: 'hot' as const };
  expect(progressModifiers([cold, hot], 9, 0, 0.5).map((m) => m.remainingInnings)).toEqual([
    10.5, 11,
  ]);
  expect(progressModifiers([cold], 9, 0, -0.5)[0].remainingInnings).toBe(11.5);
  expect(progressModifiers([cold], 9, 1, 0.5)[0].remainingInnings).toBe(9);
  expect(progressModifiers([{ ...cold, remainingInnings: 9 }], 9, 0, -0.5)).toEqual([]);
  expect(progressModifiers([cold], 0, 0, -0.5)[0].remainingInnings).toBe(20);
});
