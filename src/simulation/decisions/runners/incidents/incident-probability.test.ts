import { expect, it } from 'vitest';
import type { GamePitcher, LineupPlayer } from '#models/exhibition';
import type { IncidentTuning } from '#simulation/models/v3-tuning';
import { incidentProbabilities } from './incident-probability.ts';

const rates: IncidentTuning = {
  pickoffAttempt: 0.01,
  pickoffOut: 0.05,
  pickoffThrowError: 0.01,
  balk: 0.001,
  wildPitch: 0.002,
  passedBall: 0.001,
  wildPitchAirMailer: 0.5,
  offPositionMultiplier: 2,
  maxProbability: 0.1,
};
const pitcher = {
  id: 'p',
  name: 'Pitcher',
  throws: 'right',
  trainedPitcher: true,
} satisfies GamePitcher;
const catcher = {
  id: 'c',
  name: 'Catcher',
  position: 'C',
  trainedPositions: ['C'],
} satisfies LineupPlayer;

it('doubles only the rate associated with an untrained assignment', () => {
  expect(incidentProbabilities(pitcher, catcher, rates, true)).toEqual({
    wildPitch: 0.002,
    passedBall: 0.001,
  });
  const fielder = { ...catcher, trainedPositions: ['1B'] as const, superUtilityActive: true };
  expect(
    incidentProbabilities({ ...pitcher, trainedPitcher: false }, fielder, rates, true),
  ).toEqual({ wildPitch: 0.004, passedBall: 0.002 });
  expect(
    incidentProbabilities(
      pitcher,
      { ...catcher, position: '1B', trainedPositions: ['1B', 'C'] },
      rates,
      true,
    ).passedBall,
  ).toBe(0.001);
});

it('exempts a trained two-way arm, applies Air Mailer once and bounds probabilities', () => {
  const twoWay = {
    ...pitcher,
    trainedPitcher: false,
    twoWay: {
      role: 'pitcher',
      repertoire: [{ kind: 'fastball', velocity: 90 }],
      pitchingProfile: {},
    },
  } as GamePitcher;
  expect(incidentProbabilities(twoWay, catcher, rates, false).wildPitch).toBe(0.002);
  const wild = {
    ...pitcher,
    trainedPitcher: false,
    quirks: [{ key: 'airMailer', strength: 1 }],
  } as GamePitcher;
  expect(incidentProbabilities(wild, catcher, rates, true).wildPitch).toBeCloseTo(0.006);
  expect(incidentProbabilities(wild, catcher, rates, false).wildPitch).toBe(0.004);
  expect(incidentProbabilities(wild, catcher, { ...rates, wildPitch: 0.1 }, true).wildPitch).toBe(
    0.1,
  );
});
