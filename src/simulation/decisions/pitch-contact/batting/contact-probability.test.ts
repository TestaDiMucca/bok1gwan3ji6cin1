import { expect, it } from 'vitest';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { exhibitionFixture } from '#fixtures/exhibition';
import { respondToPitch } from './batting.ts';
import { respondV3 } from '#simulation/decisions/pitch-contact/plate-pitch-v3';
import { sampleContact } from '#simulation/decisions/pitch-contact/contact-geometry';
import { contactProbability, buntResponse } from './contact-probability.ts';
import { resolveRangeFielding } from '#simulation/decisions/defense/range-fielding';
const pitch = { kind: 'fastball' as const, velocity: 90, x: 0, y: 0 };
const count = { balls: 0, strikes: 0 };
it('multiplies actual contact and whiff probabilities by four and saturates safely', () => {
  expect(contactProbability(0.15, { contactScale: 4 })).toBeCloseTo(0.6);
  expect(contactProbability(0.8, { contactScale: 4 })).toBe(1);
  expect(contactProbability(0.8, { contactScale: 4, finalContactScale: 0.5 })).toBe(0.5);
  expect(contactProbability(0.9, { whiffScale: 4 })).toBeCloseTo(0.6);
  expect(contactProbability(0.75, { whiffScale: 4 })).toBe(0);
  const tuning = {
    ...standardV8.batter,
    zoneSwingRate: 1,
    zoneContactRate: 0.15,
    contactByPitch: { ...standardV8.batter.contactByPitch, fastball: 0 },
    foulRate: 0,
  };
  const draws = () => {
    const values = [0, 0.4, 0.99];
    return () => values.shift()!;
  };
  expect(respondToPitch(pitch, count, tuning, draws())).toBe('swingingStrike');
  expect(respondToPitch(pitch, count, tuning, draws(), 0, { contactScale: 4 })).toBe('inPlay');
  expect(
    respondToPitch(pitch, count, { ...tuning, zoneSwingRate: 0 }, draws(), 0, { contactScale: 4 }),
  ).toBe('calledStrike');
  expect(
    respondV3(
      { ...pitch, x: standardV8.v3!.bodyEdge + 1, y: 0 },
      count,
      exhibitionFixture.away.lineup[0],
      0,
      false,
      tuning,
      standardV8.v3!,
      draws(),
      { contactScale: 4 },
    ),
  ).toBe('hitByPitch');
});
it('counts foul bunts as physical contact while leaving the old bunt draw path unchanged', () => {
  const values = [0.9, 0.8];
  expect(buntResponse(0.5, () => values.shift()!)).toBe('swingingStrike');
  expect(buntResponse(0.5, () => 0.99, { contactScale: 4 })).toBe('foul');
  expect(buntResponse(0.5, () => 0.5, { whiffScale: 4 })).toBe('swingingStrike');
});
it('changes airborne carry before the fielding race and leaves ground balls unchanged', () => {
  const calm = standardV8.contact;
  const windy = { ...calm, airCarry: 1.15 },
    rainy = { ...calm, airCarry: 0.85 };
  const ball = sampleContact('flyout', calm, () => 0.5);
  expect(sampleContact('flyout', windy, () => 0.5).range).toBeCloseTo(ball.range * 1.15);
  expect(sampleContact('flyout', rainy, () => 0.5).range).toBeCloseTo(ball.range * 0.85);
  expect(sampleContact('groundout', windy, () => 0.5)).toEqual(
    sampleContact('groundout', rainy, () => 0.5),
  );
  const context = {
    defense: exhibitionFixture.home,
    batter: exhibitionFixture.away.lineup[0],
    firstOccupied: false,
  };
  const tuning = {
    ...calm,
    profiles: {
      ...calm.profiles,
      flyout: { angle: [30, 30] as const, distance: [0.9, 0.9] as const },
    },
  };
  const wind = resolveRangeFielding(
    'flyout',
    context,
    { ...tuning, airCarry: 1.15 },
    standardV8.v3!.range,
    () => 0.5,
    () => 0.999,
  )!;
  const rain = resolveRangeFielding(
    'flyout',
    context,
    { ...tuning, airCarry: 0.85 },
    standardV8.v3!.range,
    () => 0.5,
    () => 0.999,
  )!;
  expect(wind.contact.y).toBeGreaterThan(rain.contact.y);
  expect(wind.contact.fielding!.arrivalMs).toBeGreaterThan(rain.contact.fielding!.arrivalMs);
});
