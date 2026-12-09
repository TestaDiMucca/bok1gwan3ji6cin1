import { describe, expect, it } from 'vitest';
import { standardRangeFielding } from '#data/simulation/range-fielding';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { PlayerTraits } from '#models/player-profile';
import { resolveRangeFielding } from './range-fielding.ts';

const { home, away } = exhibitionFixture;
const batter = away.lineup[0];

function rateDefense(traits: PlayerTraits) {
  return {
    ...home,
    startingPitcher: { ...home.startingPitcher, traits },
    lineup: home.lineup.map((player) => ({ ...player, traits })),
  };
}

function draws(...values: number[]) {
  return () => values.shift() ?? 0.5;
}

function profiles(distance = 0.4) {
  return {
    ...standardV2.contact,
    profiles: {
      ...standardV2.contact.profiles,
      groundout: { angle: [-9, -9], distance: [distance, distance] },
      single: { angle: [24, 24], distance: [0.55, 0.55] },
    },
  } as const;
}

describe('timed fielding', () => {
  it('uses the same air ball and resolves a faster fielder’s marginal catch', () => {
    const run = (speed: number) =>
      resolveRangeFielding(
        'single',
        { defense: rateDefense({ speed }), batter, firstOccupied: false },
        profiles(),
        standardRangeFielding,
        () => 0.5,
        draws(0.435, 0.5),
      );
    const slow = run(-1);
    const fast = run(1);
    expect(slow).toMatchObject({
      outcome: 'single',
      contact: { x: 0, y: 0.55, fielding: { fielder: 'CF', ballArrivalMs: 3204 } },
    });
    expect(fast).toMatchObject({
      outcome: 'lineout',
      contact: { x: 0, y: 0.55, fielding: { fielder: 'CF', ballArrivalMs: 3204 } },
    });
    expect(fast?.contact.fielding?.arrivalMs).toBeLessThan(slow?.contact.fielding?.arrivalMs ?? 0);
    expect(slow?.contact.fielding?.ordinaryOut).toBeUndefined();
  });

  it('uses the same grounder and handling while a quicker read gives time to finish the play', () => {
    const tuning = {
      ...standardRangeFielding,
      recoveryMs: 720,
      ground: { ...standardRangeFielding.ground, misplay: 0.08 },
    };
    const run = (reads: number) =>
      resolveRangeFielding(
        'groundout',
        { defense: rateDefense({ reads }), batter, firstOccupied: false },
        profiles(0.24),
        tuning,
        draws(0.5, 0.5, 0.05, 0.12),
        draws(0.97, 0.3),
      );
    const slow = run(-1);
    const quick = run(1);
    expect(slow).toMatchObject({
      outcome: 'reachedOnError',
      contact: { fielding: { reactionMs: 280, misplay: 'muff', ordinaryOut: 'groundout' } },
    });
    expect(quick).toMatchObject({
      outcome: 'groundout',
      contact: { fielding: { reactionMs: 180 } },
    });
    expect(quick?.contact.fielding?.misplay).toBeUndefined();
    expect(quick?.contact.fielding?.releaseMs).toBeLessThan(slow?.contact.fielding?.releaseMs ?? 0);
  });

  it('records a routine muff as an error only when recovery costs the out', () => {
    const run = (race: number) =>
      resolveRangeFielding(
        'groundout',
        { defense: home, batter, firstOccupied: false },
        profiles(),
        standardRangeFielding,
        draws(0.5, 0.5, 0.2, 0.5),
        draws(race, 0),
      );
    expect(run(0.9998)).toMatchObject({
      outcome: 'reachedOnError',
      contact: { fielding: { misplay: 'muff', ordinaryOut: 'groundout' } },
    });
    const recovered = run(0);
    expect(recovered).toMatchObject({
      outcome: 'groundout',
      contact: { fielding: { misplay: 'muff' } },
    });
    expect(recovered?.contact.fielding?.ordinaryOut).toBeUndefined();
  });

  it('scores a clean throw that loses the race as a hit', () => {
    const tuning = {
      ...standardRangeFielding,
      ground: { ...standardRangeFielding.ground, runnerMs: 3650 },
    };
    const play = resolveRangeFielding(
      'groundout',
      { defense: home, batter, firstOccupied: false },
      profiles(),
      tuning,
      draws(0.5, 0.5, 0.2, 0.5),
      draws(0.99, 0.99),
    );
    expect(play?.outcome).toBe('single');
    expect(play?.contact.fielding?.ordinaryOut).toBeUndefined();
    expect(play?.contact.fielding?.runnerArrivalMs).toBeLessThan(
      play?.contact.fielding?.throwArrivalMs ?? 0,
    );
  });

  it('keeps grounders with runners on first on the existing force pathway', () => {
    const play = resolveRangeFielding(
      'groundout',
      { defense: home, batter, firstOccupied: true },
      profiles(),
      standardRangeFielding,
      () => 0.5,
      () => {
        throw new Error('No fielding race expected.');
      },
    );
    expect(play?.outcome).toBe('groundout');
    expect(play?.contact.fielding).toBeUndefined();
  });
});
