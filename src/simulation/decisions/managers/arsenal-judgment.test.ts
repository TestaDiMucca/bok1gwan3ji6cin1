import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV28 } from '#data/simulation/profiles/slice1/standard-v28';
import { openingState } from '#simulation/rules/game-flow';
import { emergencyArsenal } from './emergency-arsenal.ts';
import { emergencyPitcher } from './emergency-pitcher.ts';
import { emergencyCandidateValue, reducedEffort } from './emergency-judgment.ts';
import { pitchAround } from './pitch-around.ts';
import { pitchQualityAdjustment } from '#simulation/decisions/pitch-contact/pitch-response';
import { pickoffAttemptRate } from '#simulation/decisions/runners/incidents/pickoff-judgment';

it('keeps emergency arsenals stable and preserves two-way pitching', () => {
  const player = exhibitionFixture.home.lineup[1];
  const pitches = emergencyArsenal(player);
  expect(emergencyArsenal(player)).toEqual(pitches);
  expect(pitches.length).toBeGreaterThanOrEqual(1);
  expect(pitches.length).toBeLessThanOrEqual(3);
  expect(pitches.reduce((sum, pitch) => sum + (pitch.usage ?? 0), 0)).toBeCloseTo(1);
  expect(emergencyPitcher(player, { individualArsenal: true }).repertoire).toEqual(pitches);
  const skill = {
    role: 'pitcher' as const,
    repertoire: [{ kind: 'slider', velocity: 85 }] as const,
    pitchingProfile: { command: 0.7 },
  };
  expect(
    emergencyPitcher({ ...player, twoWay: skill }, { individualArsenal: true }).repertoire,
  ).toEqual(skill.repertoire);
  const high = { ...player, fieldingProfile: { arm: 1 } };
  const low = { ...player, fieldingProfile: { arm: -1 } };
  expect(emergencyCandidateValue(high, exhibitionFixture.home, true, 4)).toBeGreaterThan(
    emergencyCandidateValue(low, exhibitionFixture.home, true, 4),
  );
});

it('uses careful strength only when the score permits reduced effort', () => {
  const team = {
    ...exhibitionFixture.home,
    managerQuirks: [{ key: 'careful' as const, strength: 1 }],
  };
  const close = { ...openingState, runs: { home: 2, away: 1 } };
  expect(reducedEffort(close, team, 'p', 1, 40)).toBe(0);
  const decided = { ...close, runs: { home: 10, away: 1 } };
  let careful = 0;
  let absent = 0;
  for (let seed = 0; seed < 200; seed++) {
    careful += Number(reducedEffort(decided, team, 'p', seed, 20) > 0);
    absent += Number(reducedEffort(decided, { ...team, managerAbsent: true }, 'p', seed, 20) > 0);
  }
  expect(careful).toBeGreaterThan(absent);
});

it('shifts intent for a threat and changes only the pickoff attempt rate', () => {
  const offense = {
    ...exhibitionFixture.away,
    lineup: exhibitionFixture.away.lineup.map((p, i) => ({
      ...p,
      battingProfile: { contact: i === 0 ? 1 : -1, power: i === 0 ? 1 : -1 },
      traits: { speed: 1, reads: 1 },
    })),
  };
  const state = { ...openingState, inning: 8, bases: [offense.lineup[2].id, null, null] as const };
  const policy = standardV28.v3.arsenalJudgment;
  expect(
    pitchAround(state, offense, exhibitionFixture.home, offense.lineup[0], policy),
  ).toBeGreaterThan(0);
  expect(
    pitchAround(
      { ...state, bases: ['a', 'b', 'c'] },
      offense,
      exhibitionFixture.home,
      offense.lineup[0],
      policy,
    ),
  ).toBe(0);
  expect(pickoffAttemptRate(state, exhibitionFixture.home, offense, 0.01, 0.4)).toBeGreaterThan(
    0.01,
  );
  expect(pickoffAttemptRate(state, exhibitionFixture.home, offense, 0.01)).toBe(0.01);
  expect(pitchQualityAdjustment(1, 0.04)).toBe(0.04);
  expect(pitchQualityAdjustment(-2, 0.04)).toBe(-0.04);
  expect(pitchQualityAdjustment(undefined, 0.04)).toBe(0);
});
