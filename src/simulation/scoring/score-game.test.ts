import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import {
  earnedRunAverage,
  onBasePercentage,
  onBasePlusSlugging,
} from '#helpers/statistics/stat-rates';
import type {
  BattedBall,
  GamePosition,
  PlateAppearanceEvent,
  RunnerPlayEvent,
} from '#models/game-result';
import { createScorecard, type PlateAppearanceScoringContext } from './score-game.ts';

type Bases = GamePosition['bases'];
type Box = ReturnType<typeof createScorecard>;

const empty: Bases = [null, null, null];
const [a, b, c, d, e] = exhibitionFixture.away.lineup.map(({ id }) => id);
const groundBall: BattedBall = { x: 0.14, y: 0.3, kind: 'groundBall', launchAngle: 2 };

it('charges a strikeout to the batter replaced with two strikes', () => {
  const score = createScorecard(exhibitionFixture, 3);
  score.enterBatter('away', 'substitute', 0, 'PH');
  score.record(
    {
      batting: 'away',
      inning: 1,
      batterId: 'substitute',
      strikeoutBatterId: a,
      outcome: 'strikeout',
      outsRecorded: 1,
      scoredPlayerIds: [],
      pitches: [],
      runners: [],
      defense: [],
    },
    {
      basesBefore: empty,
      basesAfter: empty,
      outsBefore: 0,
      reconstruct: () => {
        throw new Error('unexpected');
      },
    },
  );
  const box = score.boxScore().away;
  expect(box.batting.find(({ playerId }) => playerId === a)).toMatchObject({
    atBats: 1,
    strikeouts: 1,
  });
  expect(box.batting.find(({ playerId }) => playerId === 'substitute')).toMatchObject({
    atBats: 0,
    strikeouts: 0,
  });
  expect(box.details?.batting[a].plateAppearances).toBe(1);
  expect(box.details?.batting.substitute.plateAppearances).toBe(0);
});

it('records intentional walks only in scorer version 5', () => {
  for (const version of [4, 5] as const) {
    const score = createScorecard(exhibitionFixture, version);
    score.record(
      {
        batting: 'away',
        inning: 1,
        batterId: a,
        outcome: 'walk',
        intentionalWalk: true,
        outsRecorded: 0,
        scoredPlayerIds: [],
        pitches: [],
        runners: [],
        defense: [],
      },
      {
        basesBefore: empty,
        basesAfter: [a, null, null],
        outsBefore: 0,
        reconstruct: () => {
          throw new Error('unexpected');
        },
      },
    );
    const box = score.boxScore();
    expect(box.away.batting.find(({ playerId }) => playerId === a)).toMatchObject({
      walks: 1,
      atBats: 0,
    });
    expect(box.away.details?.batting[a].intentionalWalks).toBe(version === 5 ? 1 : undefined);
    expect(box.away.details?.scoringVersion).toBe(version);
    expect(box.away.details?.batting[b].intentionalWalks).toBe(version === 5 ? 0 : undefined);
  }
});

function record(
  score: Box,
  batterId: string,
  outcome: PlateAppearanceEvent['outcome'],
  options: {
    before?: Bases;
    after?: Bases;
    outsBefore?: number;
    outsRecorded?: number;
    scored?: readonly string[];
    inning?: number;
    contact?: BattedBall;
    reconstruct?: PlateAppearanceScoringContext['reconstruct'];
    pitcherId?: string;
    actions?: PlateAppearanceEvent['actions'];
  } = {},
) {
  const {
    before = empty,
    after = empty,
    outsBefore = 0,
    outsRecorded = 0,
    scored = [],
    inning = 1,
    contact,
  } = options;
  score.record(
    {
      batting: 'away',
      inning,
      batterId,
      outcome,
      outsRecorded,
      scoredPlayerIds: scored,
      pitches: [],
      runners: [],
      defense: [],
      contact,
      actions: options.actions,
    },
    {
      basesBefore: before,
      basesAfter: after,
      outsBefore,
      reconstruct:
        options.reconstruct ??
        (() => {
          throw new Error('Unexpected shadow reconstruction.');
        }),
    },
    options.pitcherId,
  );
}

function runner(
  score: Box,
  runnerId: string,
  outcome: RunnerPlayEvent['outcome'],
  from: 1 | 2 = 1,
  inning = 1,
) {
  score.recordRunnerPlay({
    batting: 'away',
    inning,
    runnerId,
    from,
    to: from === 1 ? 2 : 3,
    outcome,
    thrown: outcome === 'caughtStealing',
    defense: [],
    afterPlateAppearances: 1,
  });
}

it('counts HBP and sacrifices as PA but not AB, and keeps runner actions separate', () => {
  const score = createScorecard(exhibitionFixture, 2);
  score.recordPitch('home', 'hitByPitch');
  record(score, a, 'hitByPitch', { after: [a, null, null] });
  runner(score, a, 'stolenBase');
  record(score, b, 'sacrificeBunt', {
    before: [null, a, null],
    after: [null, null, a],
    outsRecorded: 1,
    contact: groundBall,
  });
  record(score, c, 'sacrificeFly', {
    before: [null, null, a],
    outsBefore: 1,
    outsRecorded: 1,
    scored: [a],
  });
  record(score, d, 'strikeout', { outsBefore: 2, outsRecorded: 1 });
  score.finishHalf({ batting: 'away', inning: 1 });
  const { away, home } = score.boxScore();
  expect(
    away.batting.map(({ atBats, runsBattedIn }) => [atBats, runsBattedIn]).slice(0, 4),
  ).toEqual([
    [0, 0],
    [0, 0],
    [0, 1],
    [1, 0],
  ]);
  expect(away.details).toMatchObject({
    scoringVersion: 2,
    risp: { hits: 0, atBats: 0 },
    leftOnBase: 0,
    batting: {
      [a]: { plateAppearances: 1, hitByPitch: 1, stolenBases: 1 },
      [b]: { plateAppearances: 1, sacrificeBunts: 1 },
      [c]: { plateAppearances: 1, sacrificeFlies: 1 },
    },
  });
  expect(home.pitching).toMatchObject({ pitches: 1, outs: 3, runs: 1 });
  expect(home.details?.pitching).toMatchObject({
    earnedRuns: 1,
    hitBatters: 1,
    battersFaced: 4,
    strikes: 0,
    groundOuts: 1,
    airOuts: 1,
  });
});

it('counts actual GIDP, RISP hits, and the batter stranded on a hit followed by a third-out tag', () => {
  const score = createScorecard(exhibitionFixture, 2);
  record(score, a, 'single', { after: [a, null, null] });
  record(score, b, 'doublePlay', { before: [a, null, null], outsRecorded: 2, contact: groundBall });
  record(score, c, 'double', { outsBefore: 2, after: [null, c, null] });
  record(score, d, 'single', { before: [null, c, null], outsBefore: 2, outsRecorded: 1 });
  score.finishHalf({ batting: 'away', inning: 1 });
  expect(score.boxScore().away.details).toMatchObject({
    batting: { [b]: { groundedIntoDoublePlay: 1 } },
    risp: { hits: 1, atBats: 1 },
    leftOnBase: 1,
  });
});

it('charges a caught stealing as a pitching out without a plate appearance and leaves only other runners stranded', () => {
  const score = createScorecard(exhibitionFixture, 2);
  record(score, a, 'double', { after: [null, a, null] });
  record(score, b, 'walk', { before: [null, a, null], after: [b, a, null] });
  record(score, c, 'strikeout', { before: [b, a, null], after: [b, a, null], outsRecorded: 1 });
  record(score, d, 'strikeout', {
    before: [b, a, null],
    after: [b, a, null],
    outsBefore: 1,
    outsRecorded: 1,
  });
  runner(score, a, 'caughtStealing', 2);
  score.finishHalf({ batting: 'away', inning: 1 });
  const { away, home } = score.boxScore();
  expect(home.pitching.outs).toBe(3);
  expect(home.details?.pitching.battersFaced).toBe(4);
  expect(away.details).toMatchObject({
    batting: { [a]: { plateAppearances: 1, caughtStealing: 1 } },
    leftOnBase: 1,
  });
});

it('keeps the automatic runner unearned after a steal and credits the other earned runs', () => {
  const fixture = {
    ...exhibitionFixture,
    rules: { ...exhibitionFixture.rules, regulationInnings: 1, automaticRunner: true },
  };
  const score = createScorecard(fixture, 2);
  runner(score, a, 'stolenBase', 2, 2);
  record(score, b, 'single', {
    inning: 2,
    before: [null, null, a],
    after: [b, null, null],
    scored: [a],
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

it('keeps automatic-out baserunners out of the errorless inning', () => {
  const fixture = {
    ...exhibitionFixture,
    rules: { ...exhibitionFixture.rules, regulationInnings: 1, automaticRunner: true },
  };
  const score = createScorecard(fixture, 5);
  const pitcher = fixture.home.startingPitcher.id;
  score.recordAutomaticOut('away', 2, [null, a, null], pitcher);
  record(score, b, 'homeRun', {
    inning: 2,
    before: [null, a, null],
    after: empty,
    outsBefore: 1,
    scored: [a, b],
    reconstruct: () => ({ bases: empty, outsRecorded: 0, scoredPlayerIds: [b] }),
    pitcherId: pitcher,
  });

  expect(score.boxScore().home.pitching.runs).toBe(2);
  expect(score.boxScore().home.details?.pitching.earnedRuns).toBe(1);
});

it('keeps an error-only runner out of the errorless inning after an automatic out', () => {
  const score = createScorecard(exhibitionFixture, 5);
  const pitcher = exhibitionFixture.home.startingPitcher.id;
  record(score, a, 'reachedOnError', {
    after: [a, null, null],
    reconstruct: () => ({ bases: empty, outsRecorded: 1, scoredPlayerIds: [] }),
    pitcherId: pitcher,
  });
  score.recordAutomaticOut('away', 1, [a, null, null], pitcher);
  record(score, b, 'homeRun', {
    before: [a, null, null],
    after: empty,
    outsBefore: 1,
    scored: [a, b],
    reconstruct: () => ({ bases: empty, outsRecorded: 0, scoredPlayerIds: [b] }),
    pitcherId: pitcher,
  });

  expect(score.boxScore().home.pitching.runs).toBe(2);
  expect(score.boxScore().home.details?.pitching.earnedRuns).toBe(1);
});

it('counts no hypothetical out on catching an error-only runner stealing or run after a clean third out', () => {
  const score = createScorecard(exhibitionFixture, 2);
  const cleanOut = (bases: Bases) => ({ bases, outsRecorded: 1, scoredPlayerIds: [] });
  record(score, a, 'reachedOnError', { after: [a, null, null], reconstruct: cleanOut });
  runner(score, a, 'caughtStealing');
  record(score, b, 'strikeout', { outsBefore: 1, outsRecorded: 1 });
  record(score, c, 'homeRun', { outsBefore: 2, scored: [c] });
  record(score, d, 'reachedOnError', {
    outsBefore: 2,
    after: [d, null, null],
    reconstruct: cleanOut,
  });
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
    before: [null, a, null],
    after: [b, null, null],
    scored: [a],
    reconstruct: (bases) => ({ bases, outsRecorded: 1, scoredPlayerIds: [] }),
  });
  expect(score.boxScore().home.details?.pitching.earnedRuns).toBe(0);
  record(score, c, 'double', {
    before: [b, null, null],
    after: [null, c, b],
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

it('credits only the reliever for their outs and preserves the starter charge when a pinch runner scores', () => {
  const score = createScorecard(exhibitionFixture, 3);
  const starter = exhibitionFixture.home.startingPitcher.id;
  score.recordPitch('home', 'ball', starter);
  record(score, a, 'walk', { after: [a, null, null], pitcherId: starter });
  score.enterBatter('away', 'reserve', 0, 'PR');
  score.replaceRunner('away', a, 'reserve');
  score.enterPitcher('home', 'relief', { inning: 1, outs: 0, bases: ['reserve', null, null] });
  score.recordPitch('home', 'inPlay', 'relief');
  record(score, b, 'double', {
    before: ['reserve', null, null],
    after: [null, b, null],
    scored: ['reserve'],
    pitcherId: 'relief',
  });
  record(score, c, 'strikeout', {
    before: [null, b, null],
    after: [null, b, null],
    outsRecorded: 1,
    pitcherId: 'relief',
  });
  score.enterBatter('away', 'reserve', 0, 'CF');
  const { away, home } = score.boxScore();
  expect(home.pitchingAppearances).toMatchObject([
    {
      playerId: starter,
      started: true,
      outs: 0,
      runs: 1,
      walks: 1,
      pitches: 1,
      details: { earnedRuns: 1, battersFaced: 1 },
    },
    {
      playerId: 'relief',
      started: false,
      outs: 1,
      runs: 0,
      hits: 1,
      strikeouts: 1,
      pitches: 1,
      details: { earnedRuns: 0, battersFaced: 2 },
    },
  ]);
  expect(away.battingOrder?.slice(0, 2)).toEqual([
    { playerId: a, slot: 0, roles: ['CF'] },
    { playerId: 'reserve', slot: 0, roles: ['PR', 'CF'] },
  ]);
  expect(away.batting.find(({ playerId }) => playerId === 'reserve')).toMatchObject({
    atBats: 0,
    runs: 1,
  });
  expect(home.details?.scoringVersion).toBe(3);
});

it('credits the reliever for their own earned run after the team should already have made its third out', () => {
  const score = createScorecard(exhibitionFixture, 3);
  const starter = exhibitionFixture.home.startingPitcher.id;
  record(score, a, 'strikeout', { outsRecorded: 1 });
  record(score, b, 'strikeout', { outsBefore: 1, outsRecorded: 1 });
  record(score, c, 'walk', { outsBefore: 2, after: [c, null, null] });
  const bases = [d, c, null] as const;
  record(score, d, 'reachedOnError', {
    outsBefore: 2,
    before: [c, null, null],
    after: bases,
    reconstruct: (clean) => ({ bases: clean, outsRecorded: 1, scoredPlayerIds: [] }),
  });
  score.enterPitcher('home', 'relief', { inning: 1, outs: 2, bases });
  record(score, e, 'homeRun', {
    outsBefore: 2,
    before: bases,
    scored: [c, d, e],
    pitcherId: 'relief',
  });

  const home = score.boxScore().home;
  expect(home.details?.pitching.earnedRuns).toBe(0);
  expect(home.pitching.runs).toBe(3);
  expect(home.pitchingAppearances).toMatchObject([
    { playerId: starter, runs: 2, details: { earnedRuns: 0 } },
    { playerId: 'relief', runs: 1, details: { earnedRuns: 1 } },
  ]);
});

it('retains a clean-inning runner when the actual caught stealing originated from a different base', () => {
  const score = createScorecard(exhibitionFixture, 3);
  record(score, a, 'walk', { after: [a, null, null] });
  const bases = [b, a, null] as const;
  record(score, b, 'reachedOnError', {
    before: [a, null, null],
    after: bases,
    reconstruct: (clean) => ({
      bases: clean,
      outsRecorded: 1,
      scoredPlayerIds: [],
      outcome: 'groundout',
    }),
  });
  score.enterPitcher('home', 'relief', { inning: 1, outs: 0, bases });
  runner(score, a, 'caughtStealing', 2);
  record(score, c, 'homeRun', {
    outsBefore: 1,
    before: [b, null, null],
    scored: [b, c],
    pitcherId: 'relief',
    reconstruct: (clean) => ({
      bases: empty,
      outsRecorded: 0,
      scoredPlayerIds: clean.includes(a) ? [a, c] : [c],
      outcome: 'homeRun',
    }),
  });
  const { home } = score.boxScore();
  expect(home.pitchingAppearances).toMatchObject([
    { outs: 0, runs: 1, details: { earnedRuns: 0 } },
    { playerId: 'relief', outs: 1, runs: 1, details: { earnedRuns: 1 } },
  ]);
  expect(home.details?.pitching.earnedRuns).toBe(1);
});

it.each([
  [0, 0],
  [0, 1],
  [0, 2],
  [1, 0],
  [1, 1],
  [1, 2],
  [2, 0],
  [2, 1],
  [2, 2],
  [3, 0],
  [3, 1],
  [3, 2],
] as const)(
  'charges an inherited %i-%i walk according to Rule 9.16(h), leaving actual pitches with their pitcher',
  (balls, strikes) => {
    const score = createScorecard(exhibitionFixture, 5),
      starter = exhibitionFixture.home.startingPitcher.id;
    score.recordPitch('home', 'ball', starter);
    score.enterPitcher('home', 'relief', {
      inning: 1,
      outs: 0,
      bases: empty,
      count: { balls, strikes },
    });
    score.recordPitch('home', 'ball', 'relief');
    record(score, a, 'walk', { after: [a, null, null], pitcherId: 'relief' });
    const lines = score.boxScore().home.pitchingAppearances!;
    const owner = balls === 3 || (balls === 2 && strikes < 2) ? starter : 'relief';
    expect(lines.find((line) => line.playerId === owner)).toMatchObject({
      walks: 1,
      details: { battersFaced: 1 },
    });
    expect(lines.find((line) => line.playerId !== owner)).toMatchObject({
      walks: 0,
      details: { battersFaced: 0 },
    });
    expect(lines.map((line) => line.pitches)).toEqual([1, 1]);
  },
);

it('credits inherited two-strike strikeouts and outs to the actual reliever, not the replaced pitcher', () => {
  const score = createScorecard(exhibitionFixture, 5),
    starter = exhibitionFixture.home.startingPitcher.id;
  score.enterPitcher('home', 'relief', {
    inning: 1,
    outs: 0,
    bases: empty,
    count: { balls: 3, strikes: 2 },
  });
  record(score, a, 'strikeout', { outsRecorded: 1, pitcherId: 'relief' });
  expect(score.boxScore().home.pitchingAppearances).toMatchObject([
    { playerId: starter, strikeouts: 0, outs: 0, details: { battersFaced: 0 } },
    { playerId: 'relief', strikeouts: 1, outs: 1, details: { battersFaced: 1 } },
  ]);
});

it('carries a retained walk through successive relievers and assigns its later run and earned run to the original owner', () => {
  const score = createScorecard(exhibitionFixture, 5),
    starter = exhibitionFixture.home.startingPitcher.id;
  score.enterPitcher('home', 'relief-one', {
    inning: 1,
    outs: 0,
    bases: empty,
    count: { balls: 2, strikes: 0 },
  });
  score.enterPitcher('home', 'relief-two', {
    inning: 1,
    outs: 0,
    bases: empty,
    count: { balls: 3, strikes: 1 },
  });
  record(score, a, 'walk', { after: [a, null, null], pitcherId: 'relief-two' });
  record(score, b, 'homeRun', { before: [a, null, null], scored: [a, b], pitcherId: 'relief-two' });
  const lines = score.boxScore().home.pitchingAppearances!;
  expect(lines.find((line) => line.playerId === starter)).toMatchObject({
    walks: 1,
    runs: 1,
    details: { earnedRuns: 1, battersFaced: 1 },
  });
  expect(lines.find((line) => line.playerId === 'relief-two')).toMatchObject({
    hits: 1,
    walks: 0,
    runs: 1,
    details: { earnedRuns: 1, battersFaced: 1 },
  });
});

it('keeps legacy no-count entry walk responsibility with the active pitcher', () => {
  const score = createScorecard(exhibitionFixture, 5);
  score.enterPitcher('home', 'relief', { inning: 1, outs: 0, bases: empty });
  record(score, a, 'walk', { after: [a, null, null], pitcherId: 'relief' });
  expect(
    score.boxScore().home.pitchingAppearances?.find((line) => line.playerId === 'relief')?.walks,
  ).toBe(1);
});

it('discards an unfinished inherited-count walk when the defensive half changes', () => {
  const score = createScorecard(exhibitionFixture, 5);
  score.enterPitcher('home', 'relief', {
    inning: 1,
    outs: 2,
    bases: empty,
    count: { balls: 2, strikes: 0 },
  });
  // A runner out can end the half before this plate appearance completes.
  record(score, a, 'walk', { inning: 2, after: [a, null, null], pitcherId: 'relief' });
  expect(
    score.boxScore().home.pitchingAppearances?.find((line) => line.playerId === 'relief')?.walks,
  ).toBe(1);
});
