import { expect, it } from 'vitest';
import { standardV3 } from '#data/simulation/profiles/standard-v3';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from './game.ts';

it('scores a steal on the pitch without completing the plate appearance on a third-out tag', () => {
  const frames = [
    ...playGame({ ...exhibitionFixture, seed: 2009 }, exhibitionPitching, standardV3, 3),
  ];
  const taggedIndex = frames.findIndex(
    ({ event, position }) =>
      event.runnerPlay?.outcome === 'caughtStealing' && event.batting !== position.batting,
  );
  expect(taggedIndex).toBeGreaterThan(0);
  const { event, position, boxScore } = frames[taggedIndex];
  const before = frames[taggedIndex - 1].boxScore;
  expect(event.play).toBeUndefined();
  expect(position.bases).toEqual([null, null, null]);
  expect(position.count).toEqual({ balls: 0, strikes: 0 });
  const nextPitchForTeam = frames
    .slice(taggedIndex + 1)
    .find((frame) => frame.event.batting === event.batting)?.event;
  expect(nextPitchForTeam).toMatchObject({
    batterId: event.batterId,
    pitch: { countBefore: { balls: 0, strikes: 0 } },
  });

  const defending = event.batting === 'away' ? 'home' : 'away';
  expect(boxScore[defending].pitching.outs).toBe(before[defending].pitching.outs + 1);
  expect(boxScore[defending].details?.pitching.battersFaced).toBe(
    before[defending].details?.pitching.battersFaced,
  );
  expect(boxScore[event.batting].details?.batting[event.runnerPlay!.runnerId].caughtStealing).toBe(
    1,
  );
});

it('awards a taken body pitch without charging an at-bat, a walk, or a strike', () => {
  const frames = [
    ...playGame({ ...exhibitionFixture, seed: 2009 }, exhibitionPitching, standardV3, 3),
  ];
  const index = frames.findIndex(({ event }) => event.pitch.outcome === 'hitByPitch');
  expect(index).toBeGreaterThan(0);
  const { event, boxScore } = frames[index];
  const before = frames[index - 1].boxScore;
  expect(event.play?.outcome).toBe('hitByPitch');
  const lines = (score: typeof boxScore) =>
    score[event.batting].batting.find(({ playerId }) => playerId === event.batterId);
  expect(lines(boxScore)?.atBats).toBe(lines(before)?.atBats);
  expect(lines(boxScore)?.walks).toBe(lines(before)?.walks);
  expect(boxScore[event.batting].details?.batting[event.batterId].hitByPitch).toBe(1);
  const defending = event.batting === 'away' ? 'home' : 'away';
  expect(boxScore[defending].details?.pitching.strikes).toBe(
    before[defending].details?.pitching.strikes,
  );
});
