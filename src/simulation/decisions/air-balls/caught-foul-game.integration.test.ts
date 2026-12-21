import { expect, it } from 'vitest';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { standardV5 } from '#data/simulation/profiles/standard-v5';
import { playGame } from '#simulation/game';
import { createPlayback } from '#server/baseball/simulation/games/playback';

it('records a caught foul as a pitch and an out, not a fair contact or strikeout', () => {
  const fixture = { ...exhibitionFixture, seed: 1 };
  const tuning = { ...standardV5, v3: { ...standardV5.v3!, caughtFoulRate: 1 } };
  const frames = [...playGame(fixture, exhibitionPitching, tuning, 7)];
  const index = frames.findIndex(
    ({ event }) => event.play?.outcome === 'foulOut' && event.pitch?.countBefore.strikes === 2,
  );
  expect(index).toBeGreaterThan(0);
  const { event, boxScore } = frames[index];
  const offense = event.batting;
  const defense = offense === 'away' ? 'home' : 'away';
  const before = frames[index - 1].boxScore;
  const batter = boxScore[offense].batting.find(({ playerId }) => playerId === event.batterId)!;
  const previous = before[offense].batting.find(({ playerId }) => playerId === event.batterId)!;
  expect(event.pitch?.outcome).toBe('foul');
  expect(event.play).toMatchObject({ outcome: 'foulOut', outsRecorded: 1, scoredPlayerIds: [] });
  expect(event.play?.defense).toEqual([expect.objectContaining({ retires: event.batterId })]);
  expect(batter.atBats - previous.atBats).toBe(1);
  expect(batter.strikeouts - previous.strikeouts).toBe(0);
  expect(boxScore[offense].fairContacts).toBe(before[offense].fairContacts);
  expect(boxScore[defense].pitching.outs - before[defense].pitching.outs).toBe(1);
  expect(
    boxScore[defense].fielding!.reduce((sum, fielding) => sum + fielding.putouts, 0) -
      before[defense].fielding!.reduce((sum, fielding) => sum + fielding.putouts, 0),
  ).toBe(1);
  const frozen = { fixture, pitchers: exhibitionPitching, tuning, engine: 7 as const };
  const playback = createPlayback(frozen);
  for (let cursor = 0; cursor <= index; cursor++) playback.advance();
  const restored = createPlayback(JSON.parse(JSON.stringify(frozen)));
  for (let cursor = 0; cursor <= index; cursor++) restored.advance();
  expect(restored.snapshot()).toEqual(playback.snapshot());
  expect(
    [...playGame(fixture, exhibitionPitching, standardV5, 7)].some(
      ({ event }) => event.play?.outcome === 'foulOut',
    ),
  ).toBe(false);
});
