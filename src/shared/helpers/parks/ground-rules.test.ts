import { expect, it } from 'vitest';
import { groundRuleAt, wallSectionDegrees } from './ground-rules.ts';

it('selects wall sections by angle with a single owner at each boundary', () => {
  const rules = [
    { name: 'Left', from: -45, to: 0, award: 2 as const },
    { name: 'Right', from: 0, to: 45, award: 2 as const },
  ];
  expect(wallSectionDegrees({ x: 0, y: 1 })).toBe(0);
  expect(groundRuleAt(rules, { x: -1, y: 1 })?.name).toBe('Left');
  expect(groundRuleAt(rules, { x: 0, y: 1 })?.name).toBe('Right');
  expect(groundRuleAt(rules, { x: 1, y: 1 })?.name).toBe('Right');
  expect(groundRuleAt(rules, { x: 2, y: 1 })).toBeUndefined();
});
