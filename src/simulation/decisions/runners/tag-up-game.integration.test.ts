import { expect, it } from 'vitest';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from '#simulation/game';

it('records additional tag-ups, fielding throws and scoring in a complete replayable game', () => {
  const base = leagueTuningProfiles['standard-v5'];
  const tuning = {
    ...base,
    v3: {
      ...base.v3!,
      additionalTagUps: {
        minimumDepth: 0.35,
        attempt: 1,
        thrownOut: 0,
        maxAdjustment: 0,
        maxRareOdds: 1,
      },
    },
  };
  const fixture = { ...exhibitionFixture, seed: 12 };
  const frames = [...playGame(fixture, exhibitionPitching, tuning, 7)];
  const play = frames
    .map(({ event }) => event.play)
    .find(
      (event) =>
        (event?.outcome === 'flyout' || event?.outcome === 'lineout') &&
        event.runners.some(
          (runner) => (runner.from === 1 || runner.from === 2) && runner.result === 'safe',
        ),
    );
  expect(play).toBeDefined();
  const runner = play!.runners.find((entry) => entry.from === 1 || entry.from === 2)!;
  expect(play!.defense.some(({ at }) => at.kind === 'base' && at.base === runner.to)).toBe(true);
  expect([...playGame(fixture, exhibitionPitching, tuning, 7)]).toEqual(frames);
});
