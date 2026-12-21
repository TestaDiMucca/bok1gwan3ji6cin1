import { expect, it } from 'vitest';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import { ageModifier, projectTimeSkills } from './projection.ts';
import { durationFactor } from './injury.ts';
import { managerRetirementRate, playerRetirementChance, retirementRate } from './career.ts';

it('combines readiness and age before clamping and applies zero overrides last', () => {
  const base = {
    id: 'age-test',
    name: 'Test',
    age: 40,
    traits: { speed: 0.6 },
    battingProfile: { contact: 0.8, zoneCoverage: 0.2, power: 0.3 },
    fieldingProfile: { handling: 0.2, arm: 0.3, exchange: 0.4 },
  } as unknown as LeagueBatter;
  const projected = projectTimeSkills(base, 0.25, { speed: 0 });
  expect(projected.traits?.speed).toBe(0);
  expect(projected.battingProfile.contact).toBeCloseTo(
    0.8 + 0.25 + ageModifier(base.id, 40, 'contact'),
  );
  expect(base.traits?.speed).toBe(0.6);
  expect(base.battingProfile.contact).toBe(0.8);
  expect(ageModifier(base.id, 20, 'speed')).toBe(0);
  expect(ageModifier(base.id, 100, 'speed')).toBe(-0.45);
});

it('bounds injury duration and uses separate player and manager retirement thresholds', () => {
  expect(durationFactor(0.4, 25)).toBeCloseTo(1.2);
  expect(durationFactor(0.4, 40)).toBeCloseTo(1.4);
  expect(durationFactor(1, 90)).toBe(1.5);
  expect([27, 28, 32, 36, 40].map(retirementRate)).toEqual([0, 0.005, 0.02, 0.08, 0.2]);
  expect([44, 45, 55, 65, 70].map(managerRetirementRate)).toEqual([0, 0.01, 0.04, 0.12, 0.3]);
  expect(playerRetirementChance(27, -1, 0)).toBe(0);
  expect(playerRetirementChance(36, -0.5, 1)).toBe(playerRetirementChance(36, -0.5, 0));
  expect(playerRetirementChance(36, 0.5, 1)).toBeLessThan(playerRetirementChance(36, 0.5, 0));
});

it('projects stamina for pitching workload without changing the base rating', () => {
  const base = {
    id: 'pitcher-age',
    age: 40,
    pitchingProfile: { stamina: 0.6 },
    fieldingProfile: {},
  } as unknown as LeaguePitcher;
  const projected = projectTimeSkills(base, 0.1);
  expect(projected.pitchingProfile.stamina).toBeCloseTo(0.7 + ageModifier(base.id, 40, 'stamina'));
  expect(base.pitchingProfile.stamina).toBe(0.6);
});
