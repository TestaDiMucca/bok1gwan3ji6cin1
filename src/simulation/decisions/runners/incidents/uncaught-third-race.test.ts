import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { standardV22 } from '#data/simulation/profiles/slice1/standard-v22';
import { uncaughtThirdRace } from './uncaught-third-race.ts';

const catcher = exhibitionFixture.home.lineup.find(({ position }) => position === 'C')!;
const first = exhibitionFixture.home.lineup.find(({ position }) => position === '1B')!;
const batter = exhibitionFixture.away.lineup[0];
const { uncaughtThirdRace: race, catcherRace: throws } = standardV22.v3;

it('compares recovery and arrival on one clock and favors the runner on a tie', () => {
  const baseline = uncaughtThirdRace('wildPitch', catcher, first, batter, race, throws, () => 0.5);
  const {
    recoveryMs,
    race: { exchangeMs, flightMs, tagMs },
  } = baseline.timing;
  const seconds = (recoveryMs + exchangeMs + flightMs + tagMs) / 1000;
  const neutral = { ...batter, traits: undefined };
  const fixed = { ...race, runnerFirstSeconds: seconds, runnerJitterSeconds: 0 };
  expect(
    uncaughtThirdRace('wildPitch', catcher, first, neutral, fixed, throws, () => 0.5).safe,
  ).toBe(true);
  expect(
    uncaughtThirdRace(
      'wildPitch',
      catcher,
      first,
      neutral,
      { ...fixed, runnerFirstSeconds: seconds + 0.001 },
      throws,
      () => 0.5,
    ).safe,
  ).toBe(false);
  expect(
    uncaughtThirdRace('passedBall', catcher, first, batter, race, throws, () => 0.5).timing
      .recoveryMs,
  ).toBeLessThan(recoveryMs);
});

it('uses catcher handling, arm and exchange, first-base handling and batter speed', () => {
  const baseline = uncaughtThirdRace(
    'wildPitch',
    { ...catcher, fieldingProfile: undefined },
    { ...first, fieldingProfile: undefined },
    { ...batter, traits: undefined },
    race,
    throws,
    () => 0.5,
  ).timing;
  const skilled = uncaughtThirdRace(
    'wildPitch',
    { ...catcher, fieldingProfile: { handling: 1, exchange: 1, arm: 1 } },
    { ...first, fieldingProfile: { handling: 1 } },
    { ...batter, traits: { speed: 1 } },
    race,
    throws,
    () => 0.5,
  ).timing;
  expect(skilled.recoveryMs).toBeLessThan(baseline.recoveryMs);
  for (const key of ['exchangeMs', 'flightMs', 'tagMs', 'runnerArrivalMs'] as const)
    expect(skilled.race[key]).toBeLessThan(baseline.race[key]);
});

it.each(['wildPitch', 'passedBall'] as const)(
  'allows both results under standard timing for %s',
  (failure) => {
    const weak = { ...catcher, fieldingProfile: { handling: -1, exchange: -1, arm: -1 } };
    const fast = { ...batter, traits: { speed: 1 } };
    const draws = [0.999, 0];
    expect(
      uncaughtThirdRace(
        failure,
        weak,
        { ...first, fieldingProfile: { handling: -1 } },
        fast,
        race,
        throws,
        () => draws.shift()!,
      ).safe,
    ).toBe(true);
    expect(uncaughtThirdRace(failure, catcher, first, batter, race, throws, () => 0).safe).toBe(
      false,
    );
  },
);
