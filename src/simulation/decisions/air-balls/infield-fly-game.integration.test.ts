import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import { playGame } from '#simulation/game';
import { createPlayback } from '#server/baseball/simulation/games/playback';

it('records a dropped infield fly as one out with runners held and no error', () => {
  const fixture = { ...exhibitionFixture, seed: 8 };
  const tuning = { ...standardV5, v3: { ...standardV5.v3!, infieldFly: { dropChance: 1 } } };
  const frames = [...playGame(fixture, exhibitionPitching, tuning, 7)];
  const index = frames.findIndex(({ event }) => event.play?.outcome === 'infieldFly');
  expect(index).toBeGreaterThan(0);
  const { event, boxScore } = frames[index];
  const previous = frames[index - 1];
  const defense = event.batting === 'away' ? 'home' : 'away';
  expect(event.play).toMatchObject({
    outcome: 'infieldFly',
    outsRecorded: 1,
    scoredPlayerIds: [],
    runners: [],
    contact: { infieldFlyDropped: true },
  });
  expect(event.play?.defense).toEqual([expect.objectContaining({ retires: event.batterId })]);
  expect(boxScore[defense].errors).toBe(previous.boxScore[defense].errors);
  expect(boxScore[defense].pitching.outs - previous.boxScore[defense].pitching.outs).toBe(1);
  expect(
    boxScore[defense].fielding!.reduce((sum, fielding) => sum + fielding.putouts, 0) -
      previous.boxScore[defense].fielding!.reduce((sum, fielding) => sum + fielding.putouts, 0),
  ).toBe(1);
  const frozen = { fixture, pitchers: exhibitionPitching, tuning, engine: 7 as const };
  const playback = createPlayback(frozen);
  const replay = createPlayback(JSON.parse(JSON.stringify(frozen)));
  for (let cursor = 0; cursor <= index; cursor++)
    expect(replay.advance()).toEqual(playback.advance());
  expect(replay.snapshot()).toEqual(playback.snapshot());
  expect(
    [...playGame(fixture, exhibitionPitching, standardV5, 7)].some(
      ({ event }) => event.play?.outcome === 'infieldFly',
    ),
  ).toBe(false);
});

it('keeps baseball totals unchanged when an eligible existing popup is declared', async () => {
  const { standardV9 } = await import('#data/simulation/profiles/slice1/standard-v9');
  const without = { ...standardV9, v3: { ...standardV9.v3, infieldFly: undefined } };
  for (let seed = 1; seed <= 30; seed++) {
    const fixture = { ...exhibitionFixture, seed };
    const baseline = [...playGame(fixture, exhibitionPitching, without, 7)].at(-1)!;
    const declared = [...playGame(fixture, exhibitionPitching, standardV9, 7)].at(-1)!;
    expect(declared.position).toEqual(baseline.position);
    expect(declared.boxScore).toEqual(baseline.boxScore);
  }
});
