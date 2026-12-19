import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { ForceRaceTuning } from './force-race.ts';
import { forceRaceTestTuning as tuning } from './force-race.fixture.ts';

it('records missed force throws and safe relay throws in game events', async () => {
  const { standardV9 } = await import('#data/simulation/profiles/slice1/standard-v9');
  const { exhibitionPitching } = await import('#fixtures/exhibition');
  const { playGame } = await import('#simulation/game');
  const game = (forceRace: ForceRaceTuning) => {
    const profile = {
      ...standardV9,
      advanced: { ...standardV9.advanced, doublePlay: 1 },
      v3: { ...standardV9.v3, forceRace },
    };
    return [...playGame(exhibitionFixture, exhibitionPitching, profile, 7)];
  };
  const missed = game({ ...tuning, reactionMs: 20000, raceSpreadMs: 1 }).find(
    ({ event }) => event.play?.contact?.forceRace && event.play.outsRecorded === 0,
  )?.event.play;
  expect(missed).toMatchObject({
    outcome: 'fieldersChoice',
    outsRecorded: 0,
    contact: { fielding: { releaseMs: expect.any(Number) } },
  });
  expect(missed?.defense.at(-1)).toMatchObject({ at: { kind: 'base', base: 2 } });
  const relay = game({ ...tuning, runnerMs: 10000, relayExchangeMs: 20000, raceSpreadMs: 1 }).find(
    ({ event }) => event.play?.contact?.forceRace?.firstMs && event.play.outsRecorded === 1,
  )?.event.play;
  expect(relay).toMatchObject({ outcome: 'fieldersChoice', outsRecorded: 1 });
  expect(relay?.defense.slice(-2)).toMatchObject([
    { at: { kind: 'base', base: 2 }, retires: expect.any(String) },
    { at: { kind: 'base', base: 1 } },
  ]);
});
