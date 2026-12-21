import { expect, it } from 'vitest';
import { standardV24 } from '#data/simulation/profiles/slice1/standard-v24';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from './game.ts';

it('scores intentional hindrance as a single out through the game entry point', () => {
  const tuning = {
    ...standardV24,
    v3: {
      ...standardV24.v3,
      forceRace: { ...standardV24.v3.forceRace, raceSpreadMs: 100000 },
      runnerInterference: { chance: 1, windowMs: 100000 },
    },
  };
  const plays = Array.from({ length: 12 }, (_, seed) =>
    [
      ...playGame({ ...exhibitionFixture, seed: seed + 100 }, exhibitionPitching, tuning, 9),
    ].flatMap(({ event }) => (event.play ? [event.play] : [])),
  )
    .flat()
    .filter((play) => play.liveBallRulings?.some(({ kind }) => kind === 'runnerInterference'));
  expect(plays.length).toBeGreaterThan(0);
  for (const play of plays) {
    expect(play.outcome).toBe('fieldersChoice');
    expect(play.outsRecorded).toBe(1);
    expect(play.defense.filter(({ retires }) => retires)).toHaveLength(1);
    expect(play.scoredPlayerIds).toHaveLength(0);
  }
});
