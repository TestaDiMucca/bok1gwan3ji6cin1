import { expect, it } from 'vitest';
import type { GamePitchEvent } from '#models/game-result';
import { createVisualTracker, sprayBin } from './visual-evidence.ts';

const pitch: GamePitchEvent = {
  sequence: 1,
  inning: 1,
  batting: 'away',
  batterId: 'batter',
  pitch: {
    kind: 'curveball',
    velocity: 78,
    x: 0,
    y: 0,
    outcome: 'inPlay',
    countBefore: { balls: 0, strikes: 0 },
  },
};

it('bins fair contact at the foul lines and caps deep contacts', () => {
  expect(sprayBin({ x: -1, y: 1 })?.split(':')[0]).toBe('0');
  expect(sprayBin({ x: 1, y: 1 })?.split(':')[0]).toBe('17');
  expect(sprayBin({ x: 0, y: 2 })).toBe('9:18');
  expect(sprayBin({ x: 2, y: 1 })).toBeUndefined();
  expect(sprayBin({ x: NaN, y: 1 })).toBeUndefined();
});

it('credits substitutions and counts hits with missing locations once', () => {
  const tracker = createVisualTracker({ away: 'a', home: 'h' });
  tracker.record(pitch);
  tracker.record({
    ...pitch,
    substitutions: [
      { team: 'home', outgoingId: 'h', incomingId: 'relief', position: 'P', reason: 'workload' },
    ],
    play: {
      inning: 1,
      batting: 'away',
      batterId: 'batter',
      outcome: 'single',
      outsRecorded: 0,
      scoredPlayerIds: [],
      pitches: [],
      runners: [],
      defense: [],
    },
  });
  tracker.record({
    type: 'prePitch',
    sequence: 3,
    inning: 1,
    batting: 'away',
    batterId: 'batter',
    pitcherId: 'relief',
    fielders: {},
    incident: { actions: [] } as never,
  });
  const result = tracker.finish();
  expect(result.home.h.pitches.curveball?.count).toBe(1);
  expect(result.home.relief.pitches.curveball).toEqual({
    count: 1,
    velocityCount: 1,
    velocitySum: 78,
    intentional: 0,
  });
  expect(result.away.batter.hits.single).toEqual({ count: 1, bins: {} });
});

it('keeps batting and pitching evidence for a two-way player and counts valid velocities only', () => {
  const tracker = createVisualTracker({ away: 'two-way', home: 'h' });
  tracker.record({ ...pitch, batting: 'home', pitcherId: 'two-way' });
  tracker.record({
    ...pitch,
    batting: 'home',
    pitcherId: 'two-way',
    pitch: { ...pitch.pitch!, velocity: NaN, intentional: true },
  });
  tracker.record({
    ...pitch,
    batterId: 'two-way',
    play: {
      inning: 1,
      batting: 'away',
      batterId: 'two-way',
      outcome: 'double',
      contact: { x: 0, y: 1, launchAngle: 15, kind: 'flyBall' },
      outsRecorded: 0,
      scoredPlayerIds: [],
      pitches: [],
      runners: [],
      defense: [],
    },
  });
  const line = tracker.finish().away['two-way'];
  expect(line.pitches.curveball).toEqual({
    count: 2,
    velocityCount: 1,
    velocitySum: 78,
    intentional: 1,
  });
  expect(line.hits.double).toEqual({ count: 1, bins: { '9:16': 1 } });
});
