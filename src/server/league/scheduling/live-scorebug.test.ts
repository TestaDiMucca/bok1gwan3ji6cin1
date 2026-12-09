import { expect, it } from 'vitest';
import type { BoxSeasonTotals } from '#models/league/league-stats';
import { exhibitionFixture } from '#fixtures/exhibition';
import { liveScorebug } from './live-scorebug.ts';

it('reads the current batter, reliever, bases and outs from the same snapshot', () => {
  const pinch = {
    ...exhibitionFixture.away.lineup[0],
    id: 'pinch',
    name: 'José García',
    firstName: 'José',
    lastName: 'García',
  };
  const relief = {
    ...exhibitionFixture.home.startingPitcher,
    id: 'relief',
    name: 'Min Park',
    firstName: 'Min',
    lastName: 'Park',
    repertoire: [{ kind: 'fastball', velocity: 90 }],
    workloadRole: 'short',
  };
  const game = {
    ...exhibitionFixture,
    status: 'playing',
    away: { ...exhibitionFixture.away, available: { bench: [pinch], relief: [] } },
    home: { ...exhibitionFixture.home, available: { bench: [], relief: [relief] } },
    position: {
      inning: 7,
      batting: 'away',
      batterId: pinch.id,
      fielders: { P: relief.id },
      bases: ['runner', null, 'runner2'],
      outs: 2,
    },
  };
  const totals = {
    [pinch.id]: { batting: { hits: 3, atBats: 10 }, pitching: null },
    [relief.id]: { batting: null, pitching: { earnedRuns: 2, outs: 18 } },
  } as unknown as BoxSeasonTotals;
  expect(liveScorebug(JSON.stringify(game), () => totals)).toEqual({
    bases: [true, false, true],
    outs: 2,
    pitcher: 'Park',
    pitcherEra: 3,
    batter: 'García',
    batterAverage: 0.3,
  });
  expect(liveScorebug(JSON.stringify({ ...game, status: 'final' }))).toBeUndefined();
  expect(liveScorebug(null)).toBeUndefined();
  expect(liveScorebug('not json')).toBeUndefined();
});
