import { expect, it } from 'vitest';
import type { CareerTotals } from '#models/league/league-stats';
import { seriesScore } from './championship.ts';

const baseline = { batting: 0.1, pitching: 4, fielding: new Map() };
const batting = {
  hits: 4,
  doubles: 0,
  triples: 0,
  homeRuns: 0,
  walks: 0,
  hitByPitch: 0,
  plateAppearances: 4,
  stolenBases: 0,
  caughtStealing: 0,
};
const pitching = { outs: 18, homeRunsAllowed: 0, walks: 0, hitBatters: 0, strikeouts: 9 };

function score(bat: object | null, pitch: object | null) {
  const totals = {
    batting: bat,
    pitching: pitch,
    fielding: [],
    fieldingAvailability: 'recorded',
  } as CareerTotals;
  return seriesScore(totals, new Map(), baseline);
}

it('credits dominant pitching, zero-out relief and both roles for a two-way player', () => {
  const hitter = score(batting, null)!;
  const starter = score(null, pitching)!;
  expect(starter).toBeGreaterThan(hitter);
  expect(score(batting, pitching)).toBeCloseTo(hitter + starter);
  expect(score(null, { ...pitching, outs: 0, strikeouts: 0, walks: 1 })).toBeCloseTo(-1 / 3);
  expect(score({ ...batting, stolenBases: null }, null)).toBeUndefined();
});
