import { expect, it } from 'vitest';
import { standardV22 } from '#data/simulation/profiles/slice1/standard-v22';
import { catcherRace, type StealRaceInputs } from './catcher-race.ts';
import { exhibitionFixture } from '#fixtures/exhibition';
import { chooseSteal, resolveSteal } from '#simulation/decisions/stealing';
import { openingState } from '#simulation/rules/game-flow';
import { defensivePlan } from '#simulation/decisions/defense/alignment';

const tuning = standardV22.v3.catcherRace;
const neutral: StealRaceInputs = {
  speed: 0,
  reads: 0,
  delivery: 0,
  windup: 0,
  exchange: 0,
  arm: 0,
  receiver: 0,
};

it('compares the tag and runner on one clock, with ties going to the runner', () => {
  const fixed = {
    ...tuning,
    runnerJitterSeconds: 0,
    noThrowChance: 0,
    runnerSecondSeconds: tuning.exchangeSeconds + tuning.flightSecondSeconds + tuning.tagSeconds,
  };
  expect(catcherRace(1, false, neutral, fixed, () => 0.9)).toMatchObject({
    caught: false,
    thrown: true,
    timing: { runnerArrivalMs: 2110 },
  });
  expect(
    catcherRace(1, false, neutral, { ...fixed, runnerSecondSeconds: 2.2 }, () => 0.9),
  ).toMatchObject({ caught: true, thrown: true });
  expect(
    catcherRace(1, false, neutral, { ...fixed, runnerSecondSeconds: 1.9 }, () => 0.9),
  ).toMatchObject({ caught: false, thrown: true });
});

it('uses the batting side to select the receiving infielder and tag skill', () => {
  const offense = exhibitionFixture.away;
  const defense = {
    ...exhibitionFixture.home,
    lineup: exhibitionFixture.home.lineup.map((player) => ({
      ...player,
      fieldingProfile: { ...player.fieldingProfile, handling: player.position === 'SS' ? 1 : -1 },
    })),
  };
  const state = {
    ...openingState,
    bases: [offense.lineup[0].id, null, null] as [string, null, null],
  };
  const intent = chooseSteal(state, offense, defense, standardV22.v3, () => 0)!;
  const pitch = { kind: 'fastball', velocity: 90, x: 0, y: 0 } as const;
  const right = resolveSteal(intent, pitch, 'right', state, 0, standardV22.v3, () => 0.9);
  const left = resolveSteal(intent, pitch, 'left', state, 0, standardV22.v3, () => 0.9);
  expect(right.defense[1].fielder).toBe('2B');
  expect(left.defense[1].fielder).toBe('SS');
  expect(left.timing!.tagMs).toBeLessThan(right.timing!.tagMs);
});

it('uses the planned pivot for steals when the defense has an alignment', () => {
  const offense = exhibitionFixture.away;
  const state = { ...openingState, bases: [offense.lineup[0].id, null, null] as const };
  const base = exhibitionFixture.home;
  const plan = defensivePlan(state, base, 'right', 0);
  const defense = {
    ...base,
    defensivePlan: { ...plan, coverage: { ...plan.coverage, 2: 'SS' as const } },
  };
  const intent = chooseSteal(state, offense, defense, standardV22.v3, () => 0)!;
  const pitch = { kind: 'fastball', velocity: 90, x: 0, y: 0 } as const;
  expect(
    resolveSteal(intent, pitch, 'right', state, 0, standardV22.v3, () => 0.9).defense[1].fielder,
  ).toBe('SS');
});

it('distinguishes a held throw from a late throw and responds to player skills', () => {
  const held = catcherRace(1, true, neutral, tuning, () => 0);
  expect(held).toMatchObject({ caught: false, thrown: false });
  const baseline = catcherRace(2, false, neutral, tuning, () => 0.9).timing;
  const skilled = catcherRace(
    2,
    false,
    { ...neutral, speed: 1, reads: 1, delivery: 1, exchange: 1, arm: 1, receiver: 1 },
    tuning,
    () => 0.9,
  ).timing;
  expect(skilled.runnerArrivalMs).toBeLessThan(baseline.runnerArrivalMs);
  expect(skilled.exchangeMs).toBeLessThan(baseline.exchangeMs);
  expect(skilled.flightMs).toBeLessThan(baseline.flightMs);
  expect(skilled.tagMs).toBeLessThan(baseline.tagMs);
  expect(
    catcherRace(2, false, { ...neutral, windup: 1 }, tuning, () => 0.9).timing.runnerArrivalMs,
  ).toBeLessThan(baseline.runnerArrivalMs);
});
