import { describe, expect, it } from 'vitest';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { parkEffectPolicy } from '#data/simulation/park-effects';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { playGame } from '#simulation/game';
import type { FrozenParkContext } from '#models/park';
import { forceRace } from '#data/simulation/profiles/slice1/matchup-tuning';
import { testParkFielding as parkFielding } from './park-fielding.fixture.ts';

const deepPark: FrozenParkContext = {
  id: 'deep',
  revision: 1,
  cityId: 'city',
  city: 'City',
  name: 'Deep Park',
  capacity: 30000,
  tier: 'earth',
  quirks: [],
  wallDistances: { leftField: 350, centerField: 440, rightField: 350 },
  policy: parkEffectPolicy,
};

const quirkPark = (key: string): FrozenParkContext => ({
  ...deepPark,
  quirks: [{ key: key as FrozenParkContext['quirks'][number]['key'], strength: 1 }],
});

describe('park fielding games', () => {
  it('records an occupied-first muff through the game and scorecard', () => {
    const profile = {
      ...standardV16,
      advanced: { ...standardV16.advanced, doublePlay: 1 },
      v3: {
        ...standardV16.v3,
        range: {
          ...standardV16.v3.range,
          parkFielding,
          recoveryMs: 3000,
          ground: { ...standardV16.v3.range.ground, misplay: 0.5 },
        },
      },
    };
    const fixture = { ...exhibitionFixture, parkContext: quirkPark('lumpyGrass') };
    const frames = [...playGame({ ...fixture, seed: 1 }, exhibitionPitching, profile, 3)];
    const error = frames.find(
      ({ event }, index) =>
        index > 0 &&
        frames[index - 1].position.bases[0] &&
        event.play?.outcome === 'reachedOnError' &&
        event.play.contact?.fielding?.misplay === 'muff',
    );
    expect(error?.event.play).toMatchObject({
      outcome: 'reachedOnError',
      outsRecorded: 0,
      contact: { fielding: { ordinaryOut: 'groundout' } },
    });
    const defense = error?.event.batting === 'away' ? 'home' : 'away';
    expect(error?.boxScore[defense].errors).toBeGreaterThan(0);
  });

  it('records a muff on an already-safe force without charging an error', () => {
    const profile = {
      ...standardV16,
      advanced: { ...standardV16.advanced, doublePlay: 1 },
      v3: {
        ...standardV16.v3,
        forceRace: { ...forceRace, reactionMs: 20000 },
        range: {
          ...standardV16.v3.range,
          parkFielding,
          recoveryMs: 3000,
          ground: { ...standardV16.v3.range.ground, misplay: 0.5 },
        },
      },
    };
    const fixture = { ...exhibitionFixture, parkContext: quirkPark('lumpyGrass') };
    const frames = [...playGame({ ...fixture, seed: 1 }, exhibitionPitching, profile, 3)];
    const safe = frames.find(
      ({ event }) =>
        event.play?.outcome === 'fieldersChoice' &&
        event.play.outsRecorded === 0 &&
        event.play.contact?.fielding?.misplay === 'muff',
    );
    expect(safe?.event.play?.contact?.forceRace).toBeDefined();
    expect(safe?.event.play?.contact?.fielding?.ordinaryOut).toBeUndefined();
  });
});
