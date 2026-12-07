import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { earnedRunAverage, onBasePercentage, onBasePlusSlugging } from '#helpers/stat-rates';
import type { BattedBall, GamePosition, PlateAppearanceEvent, RunnerPlayEvent } from '#models/game-result';
import { createScorecard, type PlateAppearanceScoringContext } from './score-game.ts';

type Bases = GamePosition['bases'];
type Box = ReturnType<typeof createScorecard>;

const empty: Bases = [null, null, null];
const [a, b, c, d] = exhibitionFixture.away.lineup.map(({ id }) => id);
const groundBall: BattedBall = { x: 0.14, y: 0.30, kind: 'groundBall', launchAngle: 2 };

function record(
  score: Box, batterId: string, outcome: PlateAppearanceEvent['outcome'], options: {
    before?: Bases; after?: Bases; outsBefore?: number; outsRecorded?: number; scored?: readonly string[];
    inning?: number; contact?: BattedBall; reconstruct?: PlateAppearanceScoringContext['reconstruct'];
  } = {},
) {
  const { before = empty, after = empty, outsBefore = 0, outsRecorded = 0, scored = [], inning = 1, contact } = options;
  score.record({ batting: 'away', inning, batterId, outcome, outsRecorded, scoredPlayerIds: scored, pitches: [], runners: [], defense: [], contact }, {
    basesBefore: before, basesAfter: after, outsBefore,
    reconstruct: options.reconstruct ?? (() => { throw new Error('Unexpected shadow reconstruction.'); }),
  });
}

function runner(score: Box, runnerId: string, outcome: RunnerPlayEvent['outcome'], from: 1 | 2 = 1, inning = 1) {
  score.recordRunnerPlay({
    batting: 'away', inning, runnerId, from, to: from === 1 ? 2 : 3, outcome, thrown: outcome === 'caughtStealing',
    defense: [], afterPlateAppearances: 1,
  });
}

it('counts HBP and sacrifices as PA but not AB, and keeps runner actions separate', () => {
  const score = createScorecard(exhibitionFixture, 2);
  score.recordPitch('home', 'hitByPitch');
  record(score, a, 'hitByPitch', { after: [a, null, null] });
  runner(score, a, 'stolenBase');
  record(score, b, 'sacrificeBunt', { before: [null, a, null], after: [null, null, a], outsRecorded: 1, contact: groundBall });
  record(score, c, 'sacrificeFly', { before: [null, null, a], outsBefore: 1, outsRecorded: 1, scored: [a] });
  record(score, d, 'strikeout', { outsBefore: 2, outsRecorded: 1 });
  score.finishHalf({ batting: 'away', inning: 1 });
  const { away, home } = score.boxScore();
  expect(away.batting.map(({ atBats, runsBattedIn }) => [atBats, runsBattedIn]).slice(0, 4)).toEqual([[0, 0], [0, 0], [0, 1], [1, 0]]);
  expect(away.details).toMatchObject({
    scoringVersion: 2, risp: { hits: 0, atBats: 0 }, leftOnBase: 0,
    batting: {
      [a]: { plateAppearances: 1, hitByPitch: 1, stolenBases: 1 },
      [b]: { plateAppearances: 1, sacrificeBunts: 1 }, [c]: { plateAppearances: 1, sacrificeFlies: 1 },
    },
  });
  expect(home.pitching).toMatchObject({ pitches: 1, outs: 3, runs: 1 });
  expect(home.details?.pitching).toMatchObject({ earnedRuns: 1, hitBatters: 1, battersFaced: 4, strikes: 0, groundOuts: 1, airOuts: 1 });
});

it('counts actual GIDP, RISP hits, and the batter stranded on a hit followed by a third-out tag', () => {
  const score = createScorecard(exhibitionFixture, 2);
  record(score, a, 'single', { after: [a, null, null] });
  record(score, b, 'doublePlay', { before: [a, null, null], outsRecorded: 2, contact: groundBall });
  record(score, c, 'double', { outsBefore: 2, after: [null, c, null] });
  record(score, d, 'single', { before: [null, c, null], outsBefore: 2, outsRecorded: 1 });
  score.finishHalf({ batting: 'away', inning: 1 });
  expect(score.boxScore().away.details).toMatchObject({
    batting: { [b]: { groundedIntoDoublePlay: 1 } }, risp: { hits: 1, atBats: 1 }, leftOnBase: 1,
  });
});

it('charges a caught stealing as a pitching out without a plate appearance and leaves only other runners stranded', () => {
  const score = createScorecard(exhibitionFixture, 2);
  record(score, a, 'double', { after: [null, a, null] });
  record(score, b, 'walk', { before: [null, a, null], after: [b, a, null] });
  record(score, c, 'strikeout', { before: [b, a, null], after: [b, a, null], outsRecorded: 1 });
  record(score, d, 'strikeout', { before: [b, a, null], after: [b, a, null], outsBefore: 1, outsRecorded: 1 });
  runner(score, a, 'caughtStealing', 2);
  score.finishHalf({ batting: 'away', inning: 1 });
  const { away, home } = score.boxScore();
  expect(home.pitching.outs).toBe(3);
  expect(home.details?.pitching.battersFaced).toBe(4);
  expect(away.details).toMatchObject({ batting: { [a]: { plateAppearances: 1, caughtStealing: 1 } }, leftOnBase: 1 });
});

it('keeps the automatic runner unearned after a steal and credits the other earned runs', () => {
  const fixture = { ...exhibitionFixture, rules: { ...exhibitionFixture.rules, regulationInnings: 1, automaticRunner: true } };
  const score = createScorecard(fixture, 2);
  runner(score, a, 'stolenBase', 2, 2);
  record(score, b, 'single', {
    inning: 2, before: [null, null, a], after: [b, null, null], scored: [a],
    reconstruct: () => ({ bases: [b, null, null], outsRecorded: 0, scoredPlayerIds: [] }),
  });
  record(score, c, 'homeRun', { inning: 2, before: [b, null, null], scored: [b, c] });
  score.finishHalf({ batting: 'away', inning: 2 });
  const { away, home } = score.boxScore();
  expect(away.details?.leftOnBase).toBe(0);
  expect(home.errors).toBe(0);
  expect(home.pitching.runs).toBe(3);
  expect(home.details?.pitching.earnedRuns).toBe(2);
});

it('counts no hypothetical out on catching an error-only runner stealing or run after a clean third out', () => {
  const score = createScorecard(exhibitionFixture, 2);
  const cleanOut = (bases: Bases) => ({ bases, outsRecorded: 1, scoredPlayerIds: [] });
  record(score, a, 'reachedOnError', { after: [a, null, null], reconstruct: cleanOut });
  runner(score, a, 'caughtStealing');
  record(score, b, 'strikeout', { outsBefore: 1, outsRecorded: 1 });
  record(score, c, 'homeRun', { outsBefore: 2, scored: [c] });
  record(score, d, 'reachedOnError', { outsBefore: 2, after: [d, null, null], reconstruct: cleanOut });
  record(score, a, 'homeRun', { outsBefore: 2, before: [d, null, null], scored: [d, a] });
  const { away, home } = score.boxScore();
  expect(away.batting.find(({ playerId }) => playerId === d)).toMatchObject({ atBats: 1, hits: 0 });
  expect(home.errors).toBe(2);
  expect(home.pitching.runs).toBe(3);
  expect(home.details?.pitching.earnedRuns).toBe(1);
});

it('credits an earlier scorer once the same runner would have scored in the reconstructed half', () => {
  const score = createScorecard(exhibitionFixture, 2);
  record(score, a, 'double', { after: [null, a, null] });
  record(score, b, 'reachedOnError', {
    before: [null, a, null], after: [b, null, null], scored: [a],
    reconstruct: (bases) => ({ bases, outsRecorded: 1, scoredPlayerIds: [] }),
  });
  expect(score.boxScore().home.details?.pitching.earnedRuns).toBe(0);
  record(score, c, 'double', {
    before: [b, null, null], after: [null, c, b],
    reconstruct: () => ({ bases: [null, c, null], outsRecorded: 0, scoredPlayerIds: [a] }),
  });
  expect(score.boxScore().home.pitching.runs).toBe(1);
  expect(score.boxScore().home.details?.pitching.earnedRuns).toBe(1);
});

it('projects known legacy rate inputs and guards missing or zero denominators', () => {
  const legacy = createScorecard(exhibitionFixture).boxScore();
  expect(legacy.away.details).not.toHaveProperty('scoringVersion');
  expect(legacy.home.details?.pitching).not.toHaveProperty('earnedRuns');
  const line = { hits: 2, walks: 1, atBats: 4 };
  const extended = { ...line, hitByPitch: 1, sacrificeFlies: 2 };
  expect(onBasePercentage(line)).toBe(0.6);
  expect(onBasePercentage(extended)).toBe(0.5);
  expect(onBasePlusSlugging(extended, 4)).toBe(1.5);
  expect(onBasePercentage({ ...extended, sacrificeFlies: null })).toBeNull();
  expect(earnedRunAverage({ earnedRuns: 2, outs: 20 })).toBe(2.7);
  expect(earnedRunAverage({ earnedRuns: 2, outs: 0 })).toBeNull();
});
