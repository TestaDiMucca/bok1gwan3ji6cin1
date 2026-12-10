import { expect, it } from 'vitest';
import { standardInjuries } from '#data/simulation/standard-injuries';
import type { GamePitchEvent } from '#models/game-result';
import { createInjuryLog } from './injuries.ts';

const event: GamePitchEvent = {
  sequence: 1,
  inning: 1,
  batting: 'away',
  batterId: 'hitter',
  pitcherId: 'pitcher',
  pitch: {
    kind: 'fastball',
    velocity: 90,
    x: 0,
    y: 0,
    outcome: 'ball',
    countBefore: { balls: 0, strikes: 0 },
  },
};
const rates = { ...standardInjuries, pitcher: { chance: 0, gamesOut: [2, 2] as const } };
it('records per-pitch fatigue injuries during an unfinished plate appearance once', () => {
  const notices: string[] = [];
  const injuries = createInjuryLog(
    5,
    rates,
    (injury) => notices.push(injury.playerId),
    () => 1,
  );
  const first = injuries.record(event, false, 0);
  expect(first.injuries).toEqual([
    {
      side: 'home',
      playerId: 'pitcher',
      role: 'pitcher',
      sequence: 1,
      inning: 1,
      batting: 'away',
      afterPlateAppearances: 0,
      gamesOut: 2,
    },
  ]);
  expect(injuries.record({ ...event, sequence: 2 }, false, 0).injuries).toBeUndefined();
  expect(injuries.summary().injuries).toEqual(first.injuries);
  expect(notices).toEqual(['pitcher']);
});
it('preserves omitted fatigue behavior and does not duplicate a base pitcher injury', () => {
  expect(createInjuryLog(5, rates).record(event, false, 0)).toEqual(event);
  const log = createInjuryLog(
    5,
    { ...rates, pitcher: { chance: 1, gamesOut: [2, 2] } },
    undefined,
    () => 1,
  );
  expect(log.record(event, true, 1).injuries).toHaveLength(1);
  expect(log.summary().injuries).toHaveLength(1);
});
