import { expect, it } from 'vitest';
import type { GamePitchEvent } from '#models/game-result';
import { hotheadEjection } from './hothead.ts';

const event: GamePitchEvent = {
  sequence: 10,
  inning: 1,
  batting: 'away',
  batterId: 'batter',
  pitcherId: 'pitcher',
  pitch: {
    kind: 'fastball',
    velocity: 90,
    x: 0.98,
    y: 0,
    outcome: 'calledStrike',
    countBefore: { balls: 0, strikes: 0 },
  },
};
const hothead = { quirks: [{ key: 'hothead' as const, strength: 0.5 }] };
const input = {
  event,
  batter: hothead,
  pitcher: hothead,
  quirksEnabled: true,
  seed: 1,
  tuning: { edgeWidth: 0.1, chance: 1 },
};

it('can eject the batter on any close called strike', () => {
  for (const strikes of [0, 1, 2]) {
    expect(
      hotheadEjection({
        ...input,
        event: { ...event, pitch: { ...event.pitch, countBefore: { balls: 1, strikes } } },
      }),
    ).toEqual({ side: 'away', playerId: 'batter', role: 'batter', reason: 'arguingCall' });
  }
});

it('can eject the pitcher only on close ball four', () => {
  const pitch = { ...event.pitch, outcome: 'ball' as const, x: 1.05 };
  expect(
    hotheadEjection({
      ...input,
      event: { ...event, pitch: { ...pitch, countBefore: { balls: 3, strikes: 2 } } },
    }),
  ).toEqual({ side: 'home', playerId: 'pitcher', role: 'pitcher', reason: 'arguingCall' });
  expect(
    hotheadEjection({
      ...input,
      event: { ...event, pitch: { ...pitch, countBefore: { balls: 2, strikes: 2 } } },
    }),
  ).toBeUndefined();
});

it('does not eject for non-close pitches, swings, absent quirks, or disabled tuning', () => {
  expect(hotheadEjection({ ...input, tuning: undefined })).toBeUndefined();
  expect(hotheadEjection({ ...input, quirksEnabled: false })).toBeUndefined();
  expect(hotheadEjection({ ...input, batter: {} })).toBeUndefined();
  expect(
    hotheadEjection({ ...input, event: { ...event, pitch: { ...event.pitch, x: 0 } } }),
  ).toBeUndefined();
  expect(
    hotheadEjection({
      ...input,
      event: { ...event, pitch: { ...event.pitch, outcome: 'swingingStrike' } },
    }),
  ).toBeUndefined();
});

it('uses a stable, independent seeded draw at the configured ten percent chance', () => {
  const results = Array.from({ length: 200 }, (_, seed) =>
    hotheadEjection({ ...input, seed, tuning: { edgeWidth: 0.1, chance: 0.1 } }),
  );
  const zeroStrength = Array.from({ length: 200 }, (_, seed) =>
    hotheadEjection({
      ...input,
      seed,
      batter: { quirks: [{ key: 'hothead', strength: 0 }] },
      tuning: { edgeWidth: 0.1, chance: 0.1 },
    }),
  );
  expect(zeroStrength).toEqual(results);
  expect(results.filter(Boolean).length).toBeGreaterThan(0);
  expect(results.filter(Boolean).length).toBeLessThan(200);
  expect(hotheadEjection({ ...input, tuning: { edgeWidth: 0.1, chance: 0.1 } })).toEqual(
    hotheadEjection({ ...input, tuning: { edgeWidth: 0.1, chance: 0.1 } }),
  );
});
