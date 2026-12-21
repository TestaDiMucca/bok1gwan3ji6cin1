import { expect, it } from 'vitest';
import { standardV24 } from '#data/simulation/profiles/slice1/standard-v24';
import { standardV23 } from '#data/simulation/profiles/slice1/standard-v23';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from '#simulation/game';

function game(profile: typeof standardV24 | typeof standardV23, quirks: boolean, seed = 2000) {
  const add = (player: (typeof exhibitionFixture.home.lineup)[number]) => ({
    ...player,
    quirks: [{ key: 'lapsing' as const, strength: 1 }],
  });
  const fixture = {
    ...exhibitionFixture,
    seed,
    differentiation: { quirks, modifiers: false },
    home: { ...exhibitionFixture.home, lineup: exhibitionFixture.home.lineup.map(add) },
    away: { ...exhibitionFixture.away, lineup: exhibitionFixture.away.lineup.map(add) },
  };
  return [...playGame(fixture, exhibitionPitching, profile, 9)];
}

it('scores seeded lapses in the game and leaves disabled or older profiles unchanged', () => {
  const profile = {
    ...standardV24,
    v3: {
      ...standardV24.v3,
      lapsing: { ...standardV24.v3.lapsing, ordinaryOutThreshold: 0, field: 0.1, throw: 1 },
    },
  };
  const frames = game(profile, true);
  const errors = frames.filter(
    ({ event }) =>
      event.play?.outcome === 'reachedOnError' && event.play.contact?.fielding?.misplay === 'muff',
  );
  const choices = Array.from({ length: 16 }, (_, index) => game(profile, true, 2000 + index))
    .flat()
    .filter(
      ({ event }) =>
        event.play?.outcome === 'fieldersChoice' && event.play.contact?.fielding?.wrongThrowBase,
    );
  expect(errors.length).toBeGreaterThan(0);
  const errorIndex = frames.findIndex((frame) => frame === errors[0]);
  expect(errorIndex).toBeGreaterThan(0);
  const defending = errors[0].event.batting === 'away' ? 'home' : 'away';
  expect(errors[0].boxScore[defending].errors).toBe(
    frames[errorIndex - 1].boxScore[defending].errors + 1,
  );
  expect(choices.length).toBeGreaterThan(0);
  for (const { event } of choices) {
    expect(event.play?.outsRecorded).toBe(0);
    expect(event.play?.defense.every(({ retires }) => !retires)).toBe(true);
  }
  expect(game(profile, true)).toEqual(frames);
  expect(
    game(profile, false).some(({ event }) => event.play?.contact?.fielding?.wrongThrowBase),
  ).toBe(false);
  expect(
    game(standardV23, true).some(({ event }) => event.play?.contact?.fielding?.wrongThrowBase),
  ).toBe(false);
});
