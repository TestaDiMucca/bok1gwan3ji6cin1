import { expect, it } from 'vitest';
import {
  interpretOpposition,
  observeOpposition,
  observePitchingScore,
  type ObservedOpposition,
} from './opposition.ts';
import type { GamePitchEvent } from '#models/game-result';
import { battingMatchup } from './opposition.ts';
import { exhibitionFixture } from '#fixtures/exhibition';

it('keeps sparse reports near the prior and adapts faster with an adaptable coach', () => {
  const observed = { pitches: 6, attempts: 3, shows: 2, contacts: 6, left: 6, right: 0 };
  const slow = interpretOpposition(undefined, observed, true, -1, 0);
  const fast = interpretOpposition(undefined, observed, true, 1, 0);
  expect(interpretOpposition(undefined, undefined, true, 0, 0).left).toBe(0.58);
  expect(fast.left).toBeGreaterThan(slow.left);
  expect(fast.bunt).toBeGreaterThan(slow.bunt);
  expect(fast.left).toBeLessThanOrEqual(1);
});

it('records visible cues once and excludes intentional pitches and bunt contact', () => {
  const observations: ObservedOpposition = {};
  const event = {
    batterId: 'b',
    pitch: { buntShown: true, buntAttempt: true },
    play: { contact: { x: -0.2 } },
  } as unknown as GamePitchEvent;
  observeOpposition(observations, event);
  expect(observations.b).toEqual({
    pitches: 1,
    shows: 1,
    attempts: 1,
    contacts: 0,
    left: 0,
    right: 0,
  });
  observeOpposition(observations, { ...event, pitch: { ...event.pitch, intentional: true } });
  expect(observations.b.pitches).toBe(1);
});

it('records eligible runner chances from pitches', () => {
  const observations: ObservedOpposition = {};
  const event = {
    batterId: 'b',
    pitcherId: 'p',
    pitch: { outcome: 'calledStrike' },
    runnerPlay: { runnerId: 'r' },
    play: { runners: [], defense: [{ retires: 'b' }], outcome: 'flyout', outsRecorded: 1 },
  } as unknown as GamePitchEvent;
  observeOpposition(observations, event, ['r', null, null]);
  expect(observations.r).toMatchObject({ runChances: 1, runAttempts: 1 });
});

it('uses the scorer line for pitcher opportunities without counting an update twice', () => {
  const observations: ObservedOpposition = {};
  const line = { playerId: 'p', outs: 7, hits: 3, walks: 2 };
  observePitchingScore(observations, [line]);
  observePitchingScore(observations, [line]);
  expect(observations.p).toMatchObject({ pitcherOpportunities: 12, pitcherOuts: 7 });
  observePitchingScore(observations, [{ ...line, outs: 9, walks: 3 }]);
  expect(observations.p).toMatchObject({ pitcherOpportunities: 15, pitcherOuts: 9 });
  observePitchingScore(observations, [
    { ...line, outs: 9, walks: 3 },
    { playerId: 'relief', outs: 1, hits: 0, walks: 0 },
  ]);
  observePitchingScore(observations, [
    { ...line, outs: 9, walks: 4 },
    { playerId: 'relief', outs: 1, hits: 0, walks: 0 },
  ]);
  expect(observations.p).toMatchObject({ pitcherOpportunities: 16, pitcherOuts: 9 });
  expect(observations.relief).toMatchObject({ pitcherOpportunities: 1, pitcherOuts: 1 });
});

it('uses observed pitcher results only when a batting coach is available', () => {
  const team = {
    ...exhibitionFixture.away,
    coaching: { batting: { id: 'coach', strength: 1, adaptability: 1 } },
  };
  const report = {
    version: 1 as const,
    cutoff: 1,
    players: {},
    pitchers: {
      p: {
        name: 'Pitcher',
        throws: 'right' as const,
        opportunities: 100,
        outRate: 0.7,
        reference: 0.68,
      },
    },
  };
  const observed = {
    pitches: 0,
    shows: 0,
    attempts: 0,
    contacts: 0,
    left: 0,
    right: 0,
    pitcherOpportunities: 10,
    pitcherOuts: 10,
  };
  expect(battingMatchup(report, 'p', team, observed)).toBeGreaterThan(
    battingMatchup(report, 'p', team),
  );
  expect(battingMatchup(report, 'p', exhibitionFixture.away, observed)).toBe(0);
});
