import { expect, it } from 'vitest';
import { standardV22 } from '#data/simulation/profiles/slice1/standard-v22';
import { standardV23 } from '#data/simulation/profiles/slice1/standard-v23';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame, simulateGame } from './game.ts';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';

it('resumes frozen coordinated games and matches accelerated scoring', () => {
  const frozen: FrozenGame = {
    fixture: { ...exhibitionFixture, seed: 2009 },
    pitchers: exhibitionPitching,
    tuning: standardV23,
    tuningProfile: 'standard-v23',
    engine: 9,
  };
  const live = createPlayback(frozen);
  const resumed = createPlayback(JSON.parse(JSON.stringify(frozen)) as FrozenGame);
  for (let i = 0; i < 30; i++) expect(resumed.advance()).toEqual(live.advance());
  while (live.snapshot().status === 'playing') expect(resumed.advance()).toEqual(live.advance());
  expect(resumed.snapshot()).toEqual(live.snapshot());
  expect(live.snapshot()).toMatchObject({
    status: 'final',
    result: simulateGame(frozen.fixture, frozen.pitchers, frozen.tuning, frozen.engine),
  });
});

it('preserves outcomes and scoring when only recording modeled motion', () => {
  const fixture = { ...exhibitionFixture, seed: 2009 };
  const legacy = [...playGame(fixture, exhibitionPitching, standardV22, 9)];
  const recorded = [
    ...playGame(
      fixture,
      exhibitionPitching,
      {
        ...standardV22,
        v3: { ...standardV22.v3, recordBallMotion: true },
      },
      9,
    ),
  ];
  const stripMotion = (value: unknown) =>
    JSON.parse(JSON.stringify(value, (key, item) => (key === 'motion' ? undefined : item)));
  expect(recorded.some(({ event }) => event.contact?.motion)).toBe(true);
  expect(stripMotion(recorded)).toEqual(stripMotion(legacy));
});

it('scores and replays coordinated plays and interference through the game entry point', () => {
  const tuning = {
    ...standardV23,
    v3: {
      ...standardV23.v3,
      coordinatedAir: {
        ...standardV23.v3.coordinatedAir,
        juggleChance: 1,
        earlyDepartureChance: 1,
        appealChance: 1,
        missedBaseChance: 1,
        batterInterferenceChance: 1,
      },
      stealSecond: { ...standardV23.v3.stealSecond, attempt: 1, safe: 1 },
      stealThird: { ...standardV23.v3.stealThird, attempt: 1, safe: 1 },
    },
  };
  const events = Array.from({ length: 12 }, (_, seed) => [
    ...playGame({ ...exhibitionFixture, seed: seed + 1 }, exhibitionPitching, tuning, 9),
  ]).flatMap((frames) => frames.map(({ event }) => event));
  expect(events.some(({ play }) => play?.outcome === 'batterInterference')).toBe(true);
  expect(
    events.some(({ play }) => play?.liveBallRulings?.some(({ reason }) => reason === 'missedBase')),
  ).toBe(true);
  expect(
    events.some(({ play }) => play?.liveBallRulings?.some(({ reason }) => reason === 'retouch')),
  ).toBe(true);
  for (const { play, contact } of events) {
    if (!play?.liveBallRulings) continue;
    expect(contact?.motion?.length).toBeGreaterThan(0);
    expect(play.defense.filter(({ retires }) => retires).length).toBe(play.outsRecorded);
  }
});
