import { expect, it } from 'vitest';
import { specialistCareerProtection } from './knuckleball-career.ts';

it('protects productive specialists only with sufficient known pitching results', () => {
  expect(specialistCareerProtection(1, 59, 0)).toBe(0);
  expect(specialistCareerProtection(1, 60, null)).toBe(0);
  expect(specialistCareerProtection(1, 60, 11)).toBe(0);
  expect(specialistCareerProtection(1, 60, 10)).toBeCloseTo(0.15);
  expect(specialistCareerProtection(0.5, 60, 10)).toBeCloseTo(0.075);
});
