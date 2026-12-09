import { expect, it } from 'vitest';
import type { GamePitchEvent, PlayOutcome } from '#models/game-result';
import { fieldPlayLabel } from './baseball.ts';

const pitch: GamePitchEvent = {
  sequence: 1,
  inning: 1,
  batting: 'away',
  batterId: 'batter',
  pitch: {
    kind: 'fastball',
    velocity: 90,
    x: 0,
    y: 0,
    outcome: 'inPlay',
    countBefore: { balls: 0, strikes: 0 },
  },
};
const outcome = (
  outcome: PlayOutcome,
  creditedRuns: string[],
  outsRecorded = 0,
): GamePitchEvent => ({
  ...pitch,
  play: {
    inning: 1,
    batting: 'away',
    batterId: 'batter',
    outcome,
    scoredPlayerIds: creditedRuns,
    outsRecorded,
    pitches: [pitch.pitch],
    runners: [],
    defense: [],
  },
});

it('announces the scored play and number of credited home run runs', () => {
  expect(fieldPlayLabel(pitch)).toBeUndefined();
  expect(fieldPlayLabel(outcome('strikeout', [], 1))).toBe('Strikeout');
  expect(fieldPlayLabel(outcome('single', [], 1))).toBe('Single');
  expect(fieldPlayLabel(outcome('homeRun', ['batter']))).toBe('Home run');
  expect(fieldPlayLabel(outcome('homeRun', ['runner1', 'runner2', 'batter']))).toBe('3R home run');
  expect(fieldPlayLabel(outcome('homeRun', ['runner1', 'runner2', 'runner3', 'batter']))).toBe(
    'Grand slam',
  );
});
