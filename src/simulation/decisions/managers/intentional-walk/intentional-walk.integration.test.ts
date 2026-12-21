import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { standardV11 } from '#data/simulation/profiles/slice1/standard-v11';
import { playGame } from '#simulation/game';
import { createPlayback } from '#server/baseball/simulation/games/playback';

it('records four real intentional balls and resumes the same frozen game between them', () => {
  const tuning = {
    ...standardV11,
    v3: {
      ...standardV11.v3,
      intentionalWalk: {
        ...standardV11.v3.intentionalWalk,
        minimumInning: 1,
        maximumMargin: 100,
        minimumAdvantage: -100,
        probability: 1,
      },
      incidents: {
        ...standardV11.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 0,
        passedBall: 0,
      },
      stealSecond: { ...standardV11.v3.stealSecond, attempt: 0 },
      stealThird: { ...standardV11.v3.stealThird, attempt: 0 },
    },
  };
  const inputs = {
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning,
    engine: 9 as const,
    scorerVersion: 5 as const,
  };
  const frames = [...playGame(inputs.fixture, inputs.pitchers, tuning, 9)];
  const index = frames.findIndex(({ event }) => event.play?.intentionalWalk);
  expect(index).toBeGreaterThan(3);
  const run = frames.slice(index - 3, index + 1);
  expect(run.map(({ event }) => event.pitch?.intentional)).toEqual([true, true, true, true]);
  expect(run.map(({ event }) => event.pitch?.countBefore.balls)).toEqual([0, 1, 2, 3]);
  const batter = run[3].event.batterId!;
  const side = run[3].event.batting;
  const last = run[3].boxScore[side];
  expect(last.details?.batting[batter].intentionalWalks).toBeGreaterThan(0);
  expect(run[3].event.play?.outcome).toBe('walk');
  const one = createPlayback(inputs),
    two = createPlayback(inputs);
  for (let i = 0; i < index - 1; i++) {
    one.advance();
    two.advance();
  }
  expect(one.snapshot()).toEqual(two.snapshot());
  expect(one.advance()).toEqual(two.advance());
});

it('ends an unfinished intentional walk when a runner makes the third out', () => {
  const tuning = {
    ...standardV11,
    v3: {
      ...standardV11.v3,
      intentionalWalk: {
        ...standardV11.v3.intentionalWalk,
        minimumInning: 1,
        maximumMargin: 100,
        minimumAdvantage: -100,
        probability: 1,
      },
      incidents: {
        ...standardV11.v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: 0,
        passedBall: 0,
      },
      stealSecond: { attempt: 1, safe: 0 },
      stealThird: { attempt: 1, safe: 0 },
    },
  };
  const events = Array.from({ length: 8 }, (_, seed) => [
    ...playGame({ ...exhibitionFixture, seed: seed + 1 }, exhibitionPitching, tuning, 9),
  ]);
  const ending = events
    .flat()
    .find(
      ({ event, position }) =>
        event.pitch?.intentional &&
        event.runnerPlay?.outcome === 'caughtStealing' &&
        event.batting !== position.batting,
    );
  expect(ending).toBeDefined();
  expect(ending!.event.play).toBeUndefined();
});
