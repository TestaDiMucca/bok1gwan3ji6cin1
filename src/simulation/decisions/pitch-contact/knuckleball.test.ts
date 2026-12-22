import { expect, it, vi } from 'vitest';
import { standardV27 } from '#data/simulation/profiles/slice1/standard-v27';
import { standardV26 } from '#data/simulation/profiles/slice1/standard-v26';
import type { GamePitcher, LineupPlayer } from '#models/exhibition';
import { incidentProbabilities } from '#simulation/decisions/runners/incidents/incident-probability';
import { newOuting, recordCommand } from '#simulation/decisions/workload';
import { knuckleballContact, shapeKnuckleball } from './knuckleball.ts';

const pitcher: GamePitcher = {
  id: 'p',
  name: 'Pitcher',
  throws: 'right',
  quirks: [{ key: 'kbSpecialist', strength: 1 }],
};
const catcher: LineupPlayer = { id: 'c', name: 'Catcher', position: 'C' };
const pitch = { kind: 'knuckleball', velocity: 75, x: 0, y: 0 } as const;

it('records bounded quality only for enabled knuckleballs', () => {
  const draw = vi.fn(() => 1);
  expect(shapeKnuckleball(pitch, pitcher, undefined, true, draw)).toBe(pitch);
  expect(draw).not.toHaveBeenCalled();
  const shaped = shapeKnuckleball(pitch, pitcher, standardV27.v3.knuckleball, true, draw);
  expect(shaped.knuckleballQuality).toBe(1);
  expect(knuckleballContact(shaped, standardV27.v3.knuckleball).power).toBeLessThan(0);
  const poor = shapeKnuckleball(pitch, pitcher, standardV27.v3.knuckleball, false, () => 0);
  expect(knuckleballContact(poor, standardV27.v3.knuckleball).contact).toBeGreaterThan(0);
  expect(knuckleballContact(poor, standardV27.v3.knuckleball).power).toBeGreaterThan(0);
});

it('increases passed-ball risk for quality and reduces the increase for better catchers', () => {
  const tuning = standardV27.v3.incidents;
  const baseline = incidentProbabilities(pitcher, catcher, tuning, true).passedBall;
  const good = { ...pitch, knuckleballQuality: 1 };
  const weak = incidentProbabilities(
    pitcher,
    { ...catcher, fieldingProfile: { handling: -1 } },
    tuning,
    true,
    good,
  ).passedBall;
  const strong = incidentProbabilities(
    pitcher,
    { ...catcher, fieldingProfile: { handling: 1 } },
    tuning,
    true,
    good,
  ).passedBall;
  expect(weak).toBeCloseTo(baseline * 2);
  expect(strong).toBeGreaterThan(baseline);
  expect(strong).toBeLessThan(weak);
  expect(
    incidentProbabilities(pitcher, catcher, standardV26.v3.incidents, true, good).passedBall,
  ).toBe(baseline);
});

it('discounts only specialist knuckleballs without changing recorded pitch counts', () => {
  const outing = newOuting();
  recordCommand(outing, 0, standardV27.staff, { kind: 'knuckleball', specialist: 1 });
  recordCommand(outing, 0, standardV27.staff, { kind: 'fastball', specialist: 1 });
  recordCommand(outing, 0, standardV27.staff, { kind: 'knuckleball', specialist: 0 });
  expect(outing.pitches).toBe(3);
  expect(outing.effectivePitches).toBeCloseTo(2.8);
  const old = newOuting();
  recordCommand(old, 0, standardV26.staff, { kind: 'knuckleball', specialist: 1 });
  expect(old.effectivePitches).toBeUndefined();
});
