import { expect, it } from 'vitest';
import { contactPhysics } from '#data/simulation/profiles/slice1/matchup-tuning';
import { standardRangeFielding } from '#data/simulation/range-fielding';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { exhibitionFixture } from '#fixtures/exhibition';
import { resolveRangeFielding } from '#simulation/decisions/defense/range-fielding';
import { sampleContact } from '#simulation/decisions/pitch-contact/contact-geometry';
import { modeledExitSpeed } from './exit-speed.ts';

it('generates a deterministic bounded modeled speed with a power effect', () => {
  expect(modeledExitSpeed(undefined, contactPhysics, () => 0.5)).toBe(88);
  expect(modeledExitSpeed({ power: 1 }, contactPhysics, () => 0.5)).toBeGreaterThan(
    modeledExitSpeed({ power: -1 }, contactPhysics, () => 0.5),
  );
  expect(modeledExitSpeed({ power: 1 }, { ...contactPhysics, maximumExitSpeed: 90 }, () => 1)).toBe(
    90,
  );
});

it('uses exit speed for contact distance and ground-ball timing while leaving old paths unchanged', () => {
  const options = (speed: number) => ({
    speed,
    reference: 88,
    distancePerMph: contactPhysics.distancePerMph,
  });
  const slow = sampleContact('groundout', standardV8.contact, () => 0.5, options(70));
  const fast = sampleContact('groundout', standardV8.contact, () => 0.5, options(106));
  expect(fast.range).toBeGreaterThan(slow.range);
  expect(fast.contact.exitSpeed).toBe(106);
  expect(
    sampleContact('groundout', standardV8.contact, () => 0.5).contact.exitSpeed,
  ).toBeUndefined();
  const context = {
    defense: exhibitionFixture.home,
    batter: exhibitionFixture.away.lineup[0],
    firstOccupied: false,
  };
  const resolve = (exitSpeed: number) =>
    resolveRangeFielding(
      'groundout',
      context,
      standardV8.contact,
      standardRangeFielding,
      () => 0.5,
      () => 0.5,
      { tuning: contactPhysics, exitSpeed, recheckExtraBase: false },
    );
  expect(resolve(106)?.contact.fielding?.ballArrivalMs).toBeLessThan(
    resolve(70)!.contact.fielding!.ballArrivalMs,
  );
});

it('can turn a preselected extra-base hit into a catch through an actual range race', () => {
  const profiles = {
    ...standardV8.contact,
    profiles: {
      ...standardV8.contact.profiles,
      double: { angle: [24, 24] as const, distance: [0.55, 0.55] as const },
    },
  };
  const context = {
    defense: exhibitionFixture.home,
    batter: exhibitionFixture.away.lineup[0],
    firstOccupied: false,
  };
  expect(
    resolveRangeFielding(
      'double',
      context,
      profiles,
      standardRangeFielding,
      () => 0.5,
      () => 0,
    ),
  ).toBeUndefined();
  const result = resolveRangeFielding(
    'double',
    context,
    profiles,
    standardRangeFielding,
    () => 0.5,
    () => 0,
    { tuning: contactPhysics, exitSpeed: 88, recheckExtraBase: true },
  );
  expect(result?.outcome).toBe('lineout');
  expect(result?.contact).toMatchObject({ exitSpeed: 88, fielding: { fielder: 'CF' } });
});
