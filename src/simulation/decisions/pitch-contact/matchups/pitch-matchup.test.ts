import { expect, it } from 'vitest';
import { pitchMatchup } from '#data/simulation/profiles/slice1/matchup-tuning';
import { standardV8 } from '#data/simulation/profiles/standard-v8';
import { exhibitionFixture } from '#fixtures/exhibition';
import { applyPitchMatchup } from './pitch-matchup.ts';

const batter = { ...exhibitionFixture.away.lineup[0], bats: 'right' as const };
const pitch = { kind: 'fastball' as const, velocity: 93, x: 0.9, y: 0 };

it('applies the platoon matchup and resolves switch hitters opposite the pitcher', () => {
  const same = applyPitchMatchup(pitch, batter, 'right', standardV8.batter, 0, pitchMatchup);
  const opposite = applyPitchMatchup(pitch, batter, 'left', standardV8.batter, 0, pitchMatchup);
  const switchHitter = applyPitchMatchup(
    pitch,
    { ...batter, bats: 'switch' },
    'right',
    standardV8.batter,
    0,
    pitchMatchup,
  );
  expect(same.contactAdjustment).toBeLessThan(0);
  expect(opposite.contactAdjustment).toBeGreaterThan(0);
  expect(switchHitter.contactAdjustment).toEqual(opposite.contactAdjustment);
  expect(
    applyPitchMatchup(
      pitch,
      { ...batter, bats: undefined },
      'right',
      standardV8.batter,
      0,
      pitchMatchup,
    ).contactAdjustment,
  ).toBe(0);
});

it('uses pitch-type-relative velocity and individual edge coverage without changing the called-strike zone', () => {
  const neutral = { ...batter, bats: undefined };
  const slow = applyPitchMatchup(
    { ...pitch, velocity: 88 },
    neutral,
    'right',
    standardV8.batter,
    0,
    pitchMatchup,
  );
  const fast = applyPitchMatchup(
    { ...pitch, velocity: 98 },
    neutral,
    'right',
    standardV8.batter,
    0,
    pitchMatchup,
  );
  expect(fast.contactAdjustment).toBeLessThan(slow.contactAdjustment);
  expect(fast.batting.zoneSwingRate).toBeLessThan(slow.batting.zoneSwingRate);
  const breaking = applyPitchMatchup(
    { ...pitch, kind: 'curveball', velocity: 78 },
    neutral,
    'right',
    standardV8.batter,
    0,
    pitchMatchup,
  );
  expect(breaking.contactAdjustment).toBe(0);
  const coverage = { ...neutral, battingProfile: { ...neutral.battingProfile, zoneCoverage: 1 } };
  expect(
    applyPitchMatchup(pitch, coverage, 'right', standardV8.batter, 0, pitchMatchup)
      .contactAdjustment,
  ).toBeGreaterThan(0);
  expect(
    applyPitchMatchup({ ...pitch, x: 0 }, coverage, 'right', standardV8.batter, 0, pitchMatchup)
      .contactAdjustment,
  ).toBe(0);
  expect(applyPitchMatchup(pitch, coverage, 'right', standardV8.batter, 0)).toEqual({
    batting: standardV8.batter,
    contactAdjustment: 0,
  });
});
