import { expect, it } from 'vitest';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { standardV17 } from '#data/simulation/profiles/slice1/standard-v17';
import { standardV27 } from '#data/simulation/profiles/slice1/standard-v27';
import { standardV28 } from '#data/simulation/profiles/slice1/standard-v28';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { simulateGame } from './game.ts';
import type { PitchDecisionObservation } from './game-v3.ts';

it('replays recorded knuckleball quality from frozen inputs', () => {
  const pitchers = {
    away: [{ kind: 'knuckleball', velocity: 75 }],
    home: [{ kind: 'knuckleball', velocity: 75 }],
  } as const;
  const frozen = { fixture: exhibitionFixture, pitchers, tuning: standardV27, engine: 9 as const };
  const observed: PitchDecisionObservation[] = [];
  const playback = createPlayback(frozen, { onPitchDecision: (pitch) => observed.push(pitch) });
  const resumed = createPlayback(JSON.parse(JSON.stringify(frozen)) as typeof frozen);
  for (let i = 0; i < 17; i++) expect(resumed.advance()).toEqual(playback.advance());
  while (playback.snapshot().status === 'playing')
    expect(resumed.advance()).toEqual(playback.advance());
  expect(observed.some(({ pitch }) => pitch.knuckleballQuality !== undefined)).toBe(true);
  expect(playback.snapshot()).toMatchObject({
    status: 'final',
    result: simulateGame(exhibitionFixture, pitchers, standardV27, 9),
  });
});

it.each([standardV16, standardV17])(
  'keeps observed pitches identical through playback and resets history',
  (tuning) => {
    const observed: PitchDecisionObservation[] = [];
    const playback = createPlayback(
      { fixture: exhibitionFixture, pitchers: exhibitionPitching, tuning, engine: 9 },
      { onPitchDecision: (pitch) => observed.push(pitch) },
    );
    while (playback.snapshot().status === 'playing') playback.advance();
    expect(playback.snapshot()).toMatchObject({
      status: 'final',
      result: simulateGame(exhibitionFixture, exhibitionPitching, tuning, 9),
    });
    expect(observed.length).toBeGreaterThan(100);
    expect(observed.some(({ previous }) => previous)).toBe(true);
    for (const { pitch, previous } of observed) {
      if (pitch.countBefore.balls === 0 && pitch.countBefore.strikes === 0)
        expect(previous).toBeUndefined();
      if (previous) expect(previous.intentional).not.toBe(true);
    }
  },
);

it('rebuilds pitch history when a v17 game resumes from frozen inputs', () => {
  const frozen = {
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: standardV17,
    engine: 9 as const,
  };
  const first = createPlayback(frozen);
  const resumed = createPlayback(JSON.parse(JSON.stringify(frozen)) as typeof frozen);
  for (let i = 0; i < 17; i++) expect(resumed.advance()).toEqual(first.advance());
  expect(resumed.snapshot()).toEqual(first.snapshot());
  while (first.snapshot().status === 'playing') expect(resumed.advance()).toEqual(first.advance());
  expect(resumed.snapshot()).toEqual(first.snapshot());
});

it('records the extended repertoire consistently in live and accelerated v17 games', () => {
  const pitchers = {
    away: [
      { kind: 'fastball', velocity: 95 },
      { kind: 'sinker', velocity: 92 },
      { kind: 'cutter', velocity: 89 },
      { kind: 'sweeper', velocity: 82 },
    ],
    home: [
      { kind: 'fastball', velocity: 94 },
      { kind: 'eephus', velocity: 60, usage: 0.4 },
    ],
  } as const;
  const observed: PitchDecisionObservation[] = [];
  const playback = createPlayback(
    { fixture: exhibitionFixture, pitchers, tuning: standardV17, engine: 9 },
    { onPitchDecision: (pitch) => observed.push(pitch) },
  );
  while (playback.snapshot().status === 'playing') playback.advance();
  expect(playback.snapshot()).toMatchObject({
    status: 'final',
    result: simulateGame(exhibitionFixture, pitchers, standardV17, 9),
  });
  for (const kind of ['sinker', 'cutter', 'sweeper', 'eephus']) {
    expect(observed.some(({ pitch }) => pitch.kind === kind)).toBe(true);
  }
});

it('replays private quality and new judgment with the same frozen inputs', () => {
  const pitchers = {
    away: [
      { kind: 'sinker', velocity: 94, usage: 0.4, quality: -0.5 },
      { kind: 'slider', velocity: 85, usage: 0.6, quality: 0.8 },
    ],
    home: [{ kind: 'fastball', velocity: 93, quality: 0.4 }],
  } as const;
  const frozen = { fixture: exhibitionFixture, pitchers, tuning: standardV28, engine: 9 as const };
  const first = createPlayback(frozen);
  const resumed = createPlayback(JSON.parse(JSON.stringify(frozen)) as typeof frozen);
  while (first.snapshot().status === 'playing') {
    const event = first.advance();
    expect(resumed.advance()).toEqual(event);
    if (event?.type === 'pitch' || (event && 'pitch' in event))
      expect(event.pitch).not.toHaveProperty('quality');
  }
  expect(first.snapshot()).toMatchObject({
    status: 'final',
    result: simulateGame(exhibitionFixture, pitchers, standardV28, 9),
  });
});
