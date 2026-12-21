import { expect, it } from 'vitest';
import type {
  CareerBatting,
  CareerPitching,
  CareerTotals,
  SeasonFielding,
} from '#models/league/league-stats';
import { evaluateScouting, type ScoutingInput } from './valuation.ts';

function batting(overrides: Partial<CareerBatting> = {}): CareerBatting {
  return {
    games: 5,
    atBats: 20,
    runs: 0,
    hits: 0,
    runsBattedIn: 0,
    walks: 0,
    strikeouts: 0,
    homeRuns: 0,
    totalBases: 0,
    plateAppearances: 20,
    hitByPitch: 0,
    sacrificeFlies: 0,
    sacrificeBunts: 0,
    groundedIntoDoublePlay: 0,
    stolenBases: 0,
    caughtStealing: 0,
    doubles: 0,
    triples: 0,
    ...overrides,
  };
}
function pitching(overrides: Partial<CareerPitching> = {}): CareerPitching {
  return {
    starts: 1,
    appearances: 1,
    outs: 9,
    hits: 0,
    runs: 0,
    walks: 0,
    strikeouts: 0,
    pitches: 40,
    earnedRuns: 0,
    hitBatters: 0,
    homeRunsAllowed: 0,
    battersFaced: 9,
    strikes: 20,
    groundOuts: 0,
    airOuts: 0,
    ...overrides,
  };
}
function fielding(overrides: Partial<SeasonFielding> = {}): SeasonFielding {
  return {
    position: 'SS',
    games: 2,
    starts: 2,
    outs: 54,
    putouts: 2,
    assists: 1,
    errors: 0,
    doublePlays: 0,
    ...overrides,
  };
}
function player(playerId: string, totals: Partial<CareerTotals> = {}): ScoutingInput {
  return {
    playerId,
    totals: {
      batting: null,
      pitching: null,
      fielding: [],
      fieldingAvailability: 'recorded',
      ...totals,
    },
  };
}
const cohort = (totals: Partial<CareerTotals>) =>
  Array.from({ length: 5 }, (_, index) => player(`p${index}`, totals));

it('centers batting runs by league PA and awards replacement only for actual opportunities', () => {
  const entries = [
    player('one', { batting: batting({ hits: 1, homeRuns: 1 }) }),
    player('two', { batting: batting({ plateAppearances: 40, atBats: 40 }) }),
  ];
  const result = evaluateScouting(entries);
  expect(result[0]!.private.battingWAR).toBeCloseTo(0.178);
  expect(result[1]!.private.battingWAR).toBeCloseTo(0.022);
  expect(result[0]!.private.battingWAR! + result[1]!.private.battingWAR!).toBeCloseTo(0.2);
  expect(result[0]!.public.batting.status).toBe('insufficient');
  expect(result[0]!.private.worthScore).toBeNull();
});

it('uses the FIP numerator once and keeps earned runs out of pitching contribution', () => {
  const entries = [
    player('one', {
      pitching: pitching({ outs: 27, homeRunsAllowed: 1, walks: 2, hitBatters: 1, strikeouts: 9 }),
    }),
    player('two', {
      pitching: pitching({ outs: 54, homeRunsAllowed: 2, walks: 4, strikeouts: 12 }),
    }),
  ];
  const result = evaluateScouting(entries);
  expect(result[0]!.private.pitchingWAR).toBeCloseTo((2 / 9 + 1) / 10);
  expect(result[1]!.private.pitchingWAR).toBeCloseTo((-2 / 9 + 2) / 10);
  const changed = entries.map((entry) => ({
    ...entry,
    totals: { ...entry.totals, pitching: { ...entry.totals.pitching!, earnedRuns: 99 } },
  }));
  expect(evaluateScouting(changed)).toEqual(result);
});

it('derives singles and includes walks, hit batters and stolen-base costs in batting runs', () => {
  const entries = [
    player('events', {
      batting: batting({
        hits: 4,
        doubles: 1,
        triples: 1,
        homeRuns: 1,
        walks: 1,
        hitByPitch: 1,
        stolenBases: 1,
        caughtStealing: 1,
      }),
    }),
    player('outs', { batting: batting() }),
  ];
  const result = evaluateScouting(entries);
  expect(result[0]!.private.battingWAR).toBeCloseTo((2.91 + 2 / 3) / 10);
  expect(result[1]!.private.battingWAR).toBeCloseTo((-2.91 + 2 / 3) / 10);
});

it('retains zero-out bad appearances and all subthreshold components in a qualified two-way total', () => {
  const entries = cohort({ batting: batting(), pitching: pitching() });
  entries[0] = player('p0', { batting: batting(), pitching: pitching({ outs: 0, walks: 1 }) });
  const result = evaluateScouting(entries);
  expect(result[0]!.private.pitchingWAR).toBeCloseTo(-1 / 30);
  expect(result[0]!.public.pitching.status).toBe('insufficient');
  expect(result[0]!.public.total.status).toBe('ready');
  expect(result[0]!.private.totalWAR).toBeCloseTo(
    result[0]!.private.battingWAR! + result[0]!.private.pitchingWAR!,
  );
  const average = evaluateScouting(
    cohort({ batting: batting(), pitching: pitching(), fielding: [fielding()] }),
  )[0]!;
  expect(average.private.battingWAR).toBeCloseTo((20 * 20) / 600 / 10);
  expect(average.private.pitchingWAR).toBeCloseTo((20 * 3) / 180 / 10);
  expect(average.private.fieldingWAR).toBe(0);
  expect(average.private.totalWAR).toBeCloseTo(0.1);
  expect(average.private.worthScore).toBe(10);
});

it('uses position-centered errors with shrinkage and gives no putout, assist or double-play bonus', () => {
  const entries = [
    player('clean', { fielding: [fielding({ putouts: 8, assists: 2 })] }),
    player('error', { fielding: [fielding({ putouts: 7, assists: 2, errors: 1 })] }),
    player('first', { fielding: [fielding({ position: '1B', putouts: 100 })] }),
  ];
  const result = evaluateScouting(entries);
  const expected = (0.75 * 0.5 * 10) / 110 / 10;
  expect(result[0]!.private.fieldingWAR).toBeCloseTo(expected);
  expect(result[1]!.private.fieldingWAR).toBeCloseTo(-expected);
  expect(result[2]!.private.fieldingWAR).toBe(0);
  const changed = entries.map((entry) => ({
    ...entry,
    totals: {
      ...entry.totals,
      fielding: entry.totals.fielding.map((row) => ({ ...row, doublePlays: 100 })),
    },
  }));
  expect(evaluateScouting(changed)).toEqual(result);
});

it('uses OAA instead of the error estimate after thirty covered opportunities', () => {
  const covered = fielding({
    fieldingOpportunities: 30,
    outsAboveAverage: 2,
    coveredFieldingChances: 3,
    coveredFieldingErrors: 0,
  });
  const result = evaluateScouting([player('covered', { fielding: [covered] })]);
  expect(result[0]!.private.fieldingWAR).toBeCloseTo((2 * 0.48) / 10);
  const limited = evaluateScouting([
    player('limited', { fielding: [{ ...covered, fieldingOpportunities: 29 }] }),
  ]);
  expect(limited[0]!.private.fieldingWAR).toBe(0);
  const mixed = evaluateScouting([
    player('mixed', {
      fielding: [
        fielding({
          putouts: 7,
          assists: 1,
          errors: 2,
          fieldingOpportunities: 30,
          outsAboveAverage: 2,
          coveredFieldingChances: 3,
          coveredFieldingErrors: 1,
        }),
      ],
    }),
  ]);
  expect(mixed[0]!.private.fieldingWAR).toBeCloseTo((2 * 0.48 + (0.75 * (1.4 - 1) * 7) / 107) / 10);
});

it('distinguishes missing coverage, insufficient samples and nonparticipants', () => {
  const entries = cohort({ batting: batting(), pitching: pitching(), fielding: [fielding()] });
  for (const key of [
    'plateAppearances',
    'doubles',
    'triples',
    'hitByPitch',
    'stolenBases',
    'caughtStealing',
  ] as const) {
    const changed = [...entries, player('missing', { batting: batting({ [key]: null }) })];
    expect(evaluateScouting(changed).at(-1)!.public.batting.status).toBe('unavailable');
    expect(evaluateScouting(changed).at(-1)!.private.totalWAR).toBeNull();
  }
  for (const key of ['homeRunsAllowed', 'hitBatters'] as const) {
    expect(
      evaluateScouting([
        ...entries,
        player('missing', { batting: batting(), pitching: pitching({ [key]: null }) }),
      ]).at(-1)!.public.total.status,
    ).toBe('unavailable');
  }
  expect(
    evaluateScouting([
      ...entries,
      player('missing', { batting: batting(), fieldingAvailability: 'partial' }),
    ]).at(-1)!.public.total.status,
  ).toBe('unavailable');
  const blank = evaluateScouting([player('blank')])[0]!;
  expect(Object.values(blank.public).every((value) => value.status === 'insufficient')).toBe(true);
  expect(blank.private.totalWAR).toBe(0);
  expect(blank.private.worthScore).toBeNull();
  expect(
    evaluateScouting(
      cohort({
        batting: batting({ plateAppearances: 19 }),
        pitching: pitching({ outs: 8 }),
        fielding: [fielding({ outs: 53 })],
      }),
    )[0]!.public.total.status,
  ).toBe('insufficient');
  expect(
    evaluateScouting(cohort({ fielding: [fielding({ putouts: 1, assists: 1 })] }))[0]!.public
      .fielding.status,
  ).toBe('insufficient');
});

it('requires five eligible peers, ranks unrounded accumulated WAR and gives equal grades to ties', () => {
  const entries = Array.from({ length: 5 }, (_, i) =>
    player(`p${i}`, { batting: batting({ hits: i, homeRuns: i }) }),
  );
  const result = evaluateScouting(entries);
  expect(result.map((row) => row.public.batting.percentile)).toEqual([0, 25, 50, 75, 100]);
  expect(result.map((row) => row.public.batting.grade)).toEqual(['F', 'D', 'C', 'B', 'A']);
  expect(
    evaluateScouting(entries.slice(0, 4)).every(
      (row) => row.public.batting.status === 'insufficient',
    ),
  ).toBe(true);
  const tied = evaluateScouting(cohort({ batting: batting() }));
  expect(
    tied.every((row) => row.public.batting.percentile === 50 && row.public.batting.grade === 'C'),
  ).toBe(true);
  expect(evaluateScouting([...entries].reverse()).map((row) => row.public)).toEqual(
    [...result].reverse().map((row) => row.public),
  );
  expect(result.every((row) => row.public.pitching.status === 'insufficient')).toBe(true);
  expect(result[0]!.private.totalWAR).toBeLessThan(0);
  expect(result[0]!.private.worthScore).toBe(0);
  const larger = Array.from({ length: 24 }, (_, i) =>
    player(`p${i}`, {
      batting: batting({ hits: i, homeRuns: i, plateAppearances: 40, atBats: 40 }),
    }),
  );
  expect(evaluateScouting(larger)[16]!.public.batting).toEqual({
    status: 'ready',
    percentile: 70,
    grade: 'C',
  });
});

it('excludes incomplete and nonfinite fielding rows from both valuation and positional baselines', () => {
  const entries = cohort({ fielding: [fielding({ putouts: 7, assists: 2, errors: 1 })] });
  const before = evaluateScouting(entries);
  for (const key of ['outs', 'putouts', 'assists', 'errors'] as const) {
    for (const value of [undefined, NaN, Infinity]) {
      const bad = player('bad', {
        fielding: [fielding({ [key]: value } as Partial<SeasonFielding>)],
      });
      const after = evaluateScouting([...entries, bad]);
      expect(after.slice(0, 5)).toEqual(before);
      expect(after[5]!.public.fielding.status).toBe('unavailable');
      expect(after[5]!.private.fieldingWAR).toBeNull();
      expect(after[5]!.private.totalWAR).toBeNull();
    }
  }
});

it('keeps trait and signed quirk potential private, neutral for omitted traits and bounded', () => {
  const entries = cohort({ batting: batting() });
  const before = JSON.stringify(entries);
  const result = evaluateScouting(entries);
  const changed = evaluateScouting(
    entries.map((entry) => ({
      ...entry,
      traits: { strength: 1, riskAppetite: 1 },
      quirks: [{ key: 'leader', strength: 1 }] as const,
    })),
  );
  expect(result[0]!.private.potential).toBe(50);
  expect(changed[0]!.private.potential).toBe(67.5);
  expect(changed.map((row) => row.public)).toEqual(result.map((row) => row.public));
  expect(
    evaluateScouting([
      {
        ...entries[0]!,
        traits: { strength: 2, speed: 2, reads: 2, composure: 2 },
        quirks: [{ key: 'leader', strength: 20 }],
      },
    ])[0]!.private.potential,
  ).toBe(100);
  expect(
    evaluateScouting([
      {
        ...entries[0]!,
        traits: { strength: -2, speed: -2, reads: -2, composure: -2 },
        quirks: [{ key: 'choker', strength: 20 }],
      },
    ])[0]!.private.potential,
  ).toBe(0);
  expect(JSON.stringify(entries)).toBe(before);
  expect(JSON.stringify(result[0]!.public)).not.toMatch(/WAR|worth|potential|traits|quirks/);
  expect(
    evaluateScouting([
      {
        ...entries[0]!,
        traits: { strength: NaN, speed: Infinity },
        quirks: [
          { key: 'leader', strength: NaN },
          { key: 'choker', strength: Infinity },
        ],
      },
    ])[0]!.private.potential,
  ).toBe(50);
});
