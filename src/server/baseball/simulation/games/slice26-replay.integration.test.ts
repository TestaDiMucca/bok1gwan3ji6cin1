import { generateParkLayout } from '#data/generation/park-layout';
import { expect, it } from 'vitest';
import { standardV25 } from '#data/simulation/profiles/slice1/standard-v25';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { simulateGame } from '#simulation/game';
import { createPlayback, type FrozenGame } from './playback.ts';

it('replays and resumes the same frozen fielding policy as accelerated play', () => {
  const frozen: FrozenGame = {
    fixture: {
      ...exhibitionFixture,
      seed: 24,
      parkContext: {
        id: 'park',
        revision: 1,
        cityId: 'city',
        city: 'City',
        name: 'Park',
        capacity: 30000,
        tier: 'earth',
        quirks: [],
        policy: parkEffectPolicy,
        wallDistances: { leftField: 330, centerField: 400, rightField: 330 },
        wallHeights: { leftField: 10, centerField: 18, rightField: 10 },
        surface: { type: 'turf', condition: 65 },
        layout: {
          ...generateParkLayout('replay', 'moon', 'wooden', {
            leftField: 330,
            centerField: 400,
            rightField: 330,
          }),
          sections: [
            { from: -45, to: 0, type: 'wall', material: 'wood', height: 12 },
            { from: 0, to: 45, type: 'open', material: 'neutral' },
          ],
        },
      },
    },
    pitchers: exhibitionPitching,
    engine: 9,
    tuningProfile: 'standard-v25',
    tuning: standardV25,
  };
  const live = createPlayback(frozen);
  for (let i = 0; i < 73; i++) live.advance();
  const resumed = createPlayback(JSON.parse(JSON.stringify(frozen)) as FrozenGame);
  for (let i = 0; i < 73; i++) resumed.advance();
  expect(resumed.snapshot()).toEqual(live.snapshot());
  while (live.snapshot().status === 'playing') expect(resumed.advance()).toEqual(live.advance());
  const final = live.snapshot();
  expect(final.status).toBe('final');
  if (final.status === 'final')
    expect(final.result).toEqual(
      simulateGame(frozen.fixture, frozen.pitchers, frozen.tuning, frozen.engine),
    );
});
