import { expect, it } from 'vitest';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { pitchSelectionV1 } from '#data/simulation/profiles/slice1/standard-v17';
import { exhibitionFixture } from '#fixtures/exhibition';
import { seededRandom } from '#helpers/random';
import { pitchTypes, pitchUsage } from '#models/pitch-types';
import { respondToPitch } from './batting/batting.ts';
import { selectPlannedPitch } from './pitch-plan.ts';
import { emergencyLob, selectPitch } from './pitching.ts';

it('selects each new pitch and uses its default weight and target', () => {
  const kinds = ['sinker', 'cutter', 'sweeper', 'eephus'] as const;
  for (const kind of kinds) {
    const offering = { kind, velocity: pitchTypes[kind].referenceMph };
    expect(
      selectPitch([offering], { balls: 0, strikes: 0 }, standardV16.pitching, seededRandom(1)).kind,
    ).toBe(kind);
    const plan = selectPlannedPitch(
      [offering],
      {
        batter: exhibitionFixture.away.lineup[0],
        battingHand: 'right',
        throwingHand: 'right',
        count: { balls: 0, strikes: 0 },
      },
      standardV16.pitching,
      pitchSelectionV1,
      seededRandom(1),
    );
    expect(plan.target.kind).toBe(kind);
    expect(pitchUsage(kind)).toBeGreaterThan(0);
    expect(pitchUsage(kind, 0.5)).toBe(0.5);
  }
  expect(pitchUsage('eephus')).toBeLessThan(pitchUsage('sweeper'));
});

it('makes a recognized eephus easier to contact than a sweeper', () => {
  const pitch = { kind: 'sweeper' as const, x: 0, y: 0, velocity: 82 };
  const tuning = { ...standardV16.batter, zoneSwingRate: 1, zoneContactRate: 0.8 };
  function outcome(kind: 'sweeper' | 'eephus') {
    const draws = [0, 0.8, 0.9];
    return respondToPitch({ ...pitch, kind }, { balls: 0, strikes: 0 }, tuning, () =>
      draws.shift()!,
    );
  }
  expect(outcome('sweeper')).toBe('swingingStrike');
  expect(outcome('eephus')).toBe('inPlay');
});

it('records only very slow emergency changeups as lobs and preserves trained pitchers', () => {
  const pitch = { kind: 'changeup' as const, x: 0, y: 0, velocity: 61 };
  const emergency = { trainedPitcher: false };
  expect(emergencyLob(pitch, emergency, 61)).toEqual({ ...pitch, kind: 'eephus' });
  expect(emergencyLob({ ...pitch, velocity: 62 }, emergency, 61).kind).toBe('changeup');
  expect(emergencyLob(pitch, emergency).kind).toBe('changeup');
  expect(emergencyLob(pitch, { trainedPitcher: true }, 61).kind).toBe('changeup');
  expect(
    emergencyLob(
      pitch,
      { ...emergency, twoWay: { role: 'pitcher', repertoire: [pitch], pitchingProfile: {} } },
      61,
    ).kind,
  ).toBe('changeup');
});
