import { expect, it } from 'vitest';
import { standardV22 } from '#data/simulation/profiles/slice1/standard-v22';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from '#simulation/game';

function games(
  throwChance: number,
  runnerSeconds: number,
  loose = false,
  special: 'normal' | 'walk' | 'double' = 'normal',
  seed = 2009,
) {
  const v3 = standardV22.v3;
  const tuning = {
    ...standardV22,
    v3: {
      ...v3,
      stealSecond: { ...v3.stealSecond, attempt: 1 },
      stealThird: { ...v3.stealThird, attempt: 1 },
      intentionalWalk:
        special === 'walk'
          ? {
              ...v3.intentionalWalk,
              minimumInning: 1,
              maximumMargin: 100,
              minimumAdvantage: -100,
              probability: 1,
            }
          : v3.intentionalWalk,
      catcherRace: {
        ...v3.catcherRace,
        runnerSecondSeconds: runnerSeconds,
        runnerThirdSeconds: runnerSeconds,
        runnerJitterSeconds: 0,
        noThrowChance: throwChance,
        wideNoThrowChance: 0,
      },
      incidents: {
        ...v3.incidents,
        pickoffAttempt: 0,
        balk: 0,
        wildPitch: Number(loose),
        passedBall: 0,
        maxProbability: 1,
        looseAdvance: 0,
        looseExtraBase: 0,
        looseThrownOut: 0,
        uncaughtThirdSafe: 0,
        doubleStealAttempt: Number(special === 'double'),
      },
    },
  };
  return [...playGame({ ...exhibitionFixture, seed }, exhibitionPitching, tuning, 9)];
}

it.each([
  { runner: 0.5, hold: 0, outcome: 'stolenBase', thrown: true, stat: 'stolenBases' },
  { runner: 4, hold: 0, outcome: 'caughtStealing', thrown: true, stat: 'caughtStealing' },
  { runner: 0.5, hold: 1, outcome: 'stolenBase', thrown: false, stat: 'stolenBases' },
] as const)(
  'scores a timed $outcome with thrown=$thrown',
  ({ runner, hold, outcome, thrown, stat }) => {
    const frames = games(hold, runner);
    const index = frames.findIndex(
      ({ event }) =>
        event.runnerPlay?.timing &&
        event.runnerPlay.outcome === outcome &&
        event.runnerPlay.thrown === thrown &&
        !event.incident,
    );
    expect(index).toBeGreaterThan(0);
    const { event, boxScore } = frames[index];
    const play = event.runnerPlay!;
    const previous =
      frames[index - 1].boxScore[event.batting].details?.batting[play.runnerId][stat] ?? 0;
    expect(boxScore[event.batting].details?.batting[play.runnerId][stat]).toBe(previous + 1);
    expect(play.defense).toHaveLength(thrown ? 2 : 1);
    expect(games(hold, runner)).toEqual(frames);
  },
);

it('keeps loose-pitch resolution ahead of the catcher race', () => {
  const frames = games(0, 4, true);
  const frame = frames.find(
    ({ event }) => event.incident?.kind === 'wildPitch' && event.runnerPlay,
  );
  expect(frame).toBeDefined();
  expect(frame!.event.runnerPlay?.timing).toBeUndefined();
});

it('records steals of third and intentional-walk attempts using the timed path', () => {
  const frames = games(0, 0.5, false, 'walk');
  expect(frames.some(({ event }) => event.runnerPlay?.from === 2 && event.runnerPlay.timing)).toBe(
    true,
  );
  expect(frames.some(({ event }) => event.pitch?.intentional && event.runnerPlay?.timing)).toBe(
    true,
  );
});

it('scores an uncontested double-steal follower only after a safe lead', () => {
  let frames = games(0, 0.5, false, 'double');
  for (
    let seed = 2000;
    seed < 2040 && !frames.some(({ event }) => event.runnerPlays?.length);
    seed++
  )
    frames = games(0, 0.5, false, 'double', seed);
  const frame = frames.find(({ event }) => event.runnerPlays?.length);
  expect(frame).toBeDefined();
  const lead = frame!.event.runnerPlay!;
  const follower = frame!.event.runnerPlays![0];
  expect(lead).toMatchObject({ from: 2, to: 3, outcome: 'stolenBase' });
  expect(follower).toMatchObject({ from: 1, to: 2, outcome: 'stolenBase', thrown: false });
  for (const play of [lead, follower])
    expect(
      frame!.boxScore[frame!.event.batting].details?.batting[play.runnerId].stolenBases,
    ).toBeGreaterThan(0);
  expect(
    frames.some(
      ({ event }) => event.runnerPlay?.outcome === 'caughtStealing' && event.runnerPlays?.length,
    ),
  ).toBe(false);
});
