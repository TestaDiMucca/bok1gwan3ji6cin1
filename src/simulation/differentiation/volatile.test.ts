import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { newQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import type { GamePitchEvent } from '#models/game-result';
import { volatileEjection } from './volatile.ts';

const cold = { kind: 'cold' as const, magnitude: 0.1, remainingInnings: 9 };
const player = {
  ...exhibitionFixture.away.lineup[0],
  quirks: [{ key: 'volatile' as const, strength: 1 }],
  traits: { composure: -1 },
  modifiers: [cold],
};
const event: GamePitchEvent = {
  sequence: 1,
  inning: 2,
  batting: 'away',
  batterId: player.id,
  pitcherId: exhibitionFixture.home.startingPitcher.id,
  pitch: {
    kind: 'fastball',
    velocity: 90,
    x: 0,
    y: 0,
    outcome: 'swingingStrike',
    countBefore: { balls: 0, strikes: 2 },
  },
  play: {
    inning: 2,
    batting: 'away',
    batterId: player.id,
    outcome: 'strikeout',
    outsRecorded: 1,
    scoredPlayerIds: [],
    pitches: [],
    runners: [],
    defense: [],
  },
};
const input = {
  event,
  batter: player,
  pitcher: exhibitionFixture.home.startingPitcher,
  enabled: true,
  seed: 1,
  tuning: { ...newQuirkTuning, volatileChance: 1 },
};

it('requires an active personal cold streak and a completed adverse appearance', () => {
  expect(
    volatileEjection({
      ...input,
      batter: { ...player, modifiers: [{ ...cold, source: 'context' }] },
    }),
  ).toBeUndefined();
  expect(volatileEjection(input)).toMatchObject({
    playerId: player.id,
    role: 'batter',
    reason: 'rage',
  });
  expect(volatileEjection({ ...input, event: { ...event, play: undefined } })).toBeUndefined();
  expect(
    volatileEjection({
      ...input,
      batter: { ...player, modifiers: [{ ...cold, source: 'civic' }] },
    }),
  ).toBeUndefined();
  expect(
    volatileEjection({ ...input, batter: { ...player, traits: { composure: 1 } } }),
  ).toBeUndefined();
  expect(
    volatileEjection({ ...input, event: { ...event, play: { ...event.play!, outcome: 'walk' } } }),
  ).toBeUndefined();
});

it('uses the active pitcher for a hit or walk and respects the chance and switch', () => {
  const hit = { ...event, play: { ...event.play!, outcome: 'single' as const } };
  expect(
    volatileEjection({ ...input, event: hit, pitcher: { ...player, id: 'pitcher' } }),
  ).toMatchObject({ playerId: 'pitcher', side: 'home', role: 'pitcher' });
  expect(volatileEjection({ ...input, enabled: false })).toBeUndefined();
  expect(
    volatileEjection({ ...input, tuning: { ...newQuirkTuning, volatileChance: 0 } }),
  ).toBeUndefined();
});

it('suppresses rage while the player has an active Enforcer', () => {
  const offense = {
    ...exhibitionFixture.away,
    managerQuirks: [{ key: 'enforcer' as const, strength: 1 }],
  };
  expect(volatileEjection({ ...input, offense })).toBeUndefined();
  expect(
    volatileEjection({ ...input, offense: { ...offense, managerAbsent: true } }),
  ).toMatchObject({
    playerId: player.id,
    reason: 'rage',
  });
});

it('allows Indifferent to trigger Volatile only when the policy enables it', () => {
  const batter = {
    ...player,
    modifiers: [{ kind: 'indifferent' as const, magnitude: 1, remainingInnings: 9 }],
  };
  expect(volatileEjection({ ...input, batter })).toBeUndefined();
  expect(volatileEjection({ ...input, batter, doldrums: true })).toMatchObject({
    playerId: player.id,
    reason: 'rage',
  });
  expect(
    volatileEjection({ ...input, batter, doldrums: true, event: { ...event, inning: 10 } }),
  ).toBeUndefined();
});
