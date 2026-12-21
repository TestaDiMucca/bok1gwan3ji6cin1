import { expect, it } from 'vitest';
import { standardV16 } from '#data/simulation/profiles/slice1/standard-v16';
import { standardV17 } from '#data/simulation/profiles/slice1/standard-v17';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { simulateGame } from './game.ts';
import type { PitchDecisionObservation } from './game-v3.ts';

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
