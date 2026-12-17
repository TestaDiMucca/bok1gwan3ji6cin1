import type { CalibrationConfig } from './config.ts';
import { runKey } from './config.ts';
import type { runCalibration } from './run.ts';

export type CalibrationResult = Awaited<ReturnType<typeof runCalibration>>;

// The 2019 totals include both DH and non-DH games and provide historical context.
const references = {
  2025: {
    runsPerClubGame: 4.447,
    strikeoutRate: 0.222,
    walkRate: 0.084,
    homeRunRate: 0.031,
    groundBallRate: 0.424,
    source: 'https://www.baseball-reference.com/leagues/majors/2025-standard-batting.shtml',
    groundBallSource:
      'https://baseballsavant.mlb.com/leaderboard/batted-ball?type=league&year=2025',
  },
  2019: {
    runsPerClubGame: 4.83,
    strikeoutRate: 0.23,
    walkRate: 0.085,
    homeRunRate: 0.036,
    source: 'https://www.baseball-reference.com/tools/share.fcgi?id=4zu0j',
  },
};

function ratio(numerator: number, denominator: number) {
  return denominator ? numerator / denominator : null;
}

function rates(result: CalibrationResult) {
  const r = result.summary.raw;
  const p = result.summary.pitchDiagnostics?.total;
  return {
    runsPerClubGame: ratio(r.runs, r.clubGames),
    strikeoutRate: ratio(r.strikeouts, r.plateAppearances),
    walkRate: ratio(r.walks, r.plateAppearances),
    homeRunRate: ratio(r.homeRuns, r.plateAppearances),
    hitByPitchRate: ratio(r.hitByPitch, r.plateAppearances),
    groundBallRate: ratio(r.groundBalls, r.fairContacts),
    pitchesPerPA: ratio(r.pitches, r.plateAppearances),
    stealAttemptRate: ratio(r.stealAttempts, r.takenPitchStealOpportunities),
    stealSuccessRate: ratio(r.stolenBases, r.stealAttempts),
    swingRate: p ? ratio(p.swings, p.pitches) : null,
    chaseRate: p ? ratio(p.outsideSwings, p.outsidePitches) : null,
    contactRate: p ? ratio(p.contacts, p.swings) : null,
    whiffRate: p ? ratio(p.swings - p.contacts, p.swings) : null,
    calledStrikeRate: p ? ratio(p.calledStrikes, p.calledStrikes + p.balls) : null,
  };
}

type Rates = ReturnType<typeof rates>;

function difference(current: Rates, baseline: Rates) {
  return Object.fromEntries(
    (Object.keys(current) as (keyof Rates)[]).map((key) => [
      key,
      current[key] === null || baseline[key] === null ? null : current[key]! - baseline[key]!,
    ]),
  );
}

export function comparisonReport(config: CalibrationConfig, results: CalibrationResult[]) {
  const rows = results.map((result) => {
    const reference = references[result.referenceSeason as keyof typeof references];
    const values = rates(result);
    const referenceEligible = !Object.values(result.differentiation).some(Boolean);
    const targetDifferences = referenceEligible
      ? Object.fromEntries(
          Object.entries(reference)
            .filter(([, value]) => typeof value === 'number')
            .map(([key, value]) => [
              key,
              values[key as keyof Rates] === null
                ? null
                : values[key as keyof Rates]! - Number(value),
            ]),
        )
      : null;
    return {
      key: runKey(result),
      seed: result.seed,
      profile: result.profile,
      designatedHitter: result.designatedHitter,
      variant: result.variant,
      adjusted: Boolean(result.adjusted),
      games: result.summary.games,
      raw: result.summary.raw,
      rates: values,
      referenceSeason: result.referenceSeason,
      referenceEligible,
      targetDifferences,
      timing: result.timing,
      verification: result.verification,
      detailFile: `runs/${runKey(result)}/result.json`,
    };
  });
  const comparisons = rows.flatMap((row) => {
    const peers = rows.filter(
      (other) =>
        other.seed === row.seed &&
        other.designatedHitter === row.designatedHitter &&
        !other.adjusted,
    );
    const baselines = row.adjusted
      ? [peers.find((other) => other.profile === row.profile && other.variant === row.variant)]
      : [
          peers.find(
            (other) => other.profile === config.profiles[0] && other.variant === row.variant,
          ),
          ...(config.matrix
            ? [peers.find((other) => other.profile === row.profile && other.variant === 'off')]
            : []),
        ];
    return baselines.flatMap((baseline) =>
      baseline && baseline.key !== row.key
        ? [
            {
              baseline: baseline.key,
              candidate: row.key,
              difference: difference(row.rates, baseline.rates),
            },
          ]
        : [],
    );
  });
  return {
    format: 1,
    config,
    references,
    notes: [
      'Differences are candidate minus baseline. Rates use raw counts.',
      'Matrix variants also compare against the off variant for the same profile.',
      'Screen mode freezes opening cards with the first profile and does not advance league state.',
      'The 2019 reference includes both DH and non-DH games.',
      'Runs with quirks or modifiers do not report differences from real-stat targets.',
      'Steal opportunities count eligible taken pitches. Multiple steals can occur on one pitch.',
      'Pitch diagnostics exclude intentional pitches. Group counts are in each detail file.',
      'Called strike rate uses called strikes plus balls as the denominator.',
      'Pickoff attempts include holds and errors. Pickoff outs count recorded outs.',
    ],
    runs: rows,
    comparisons,
  };
}

export function summaryLine(result: CalibrationResult) {
  const r = rates(result);
  const show = (value: number | null) => (value === null ? '—' : value.toFixed(3));
  return `${runKey(result)}  games=${result.summary.games}  R/G=${show(r.runsPerClubGame)}  K=${show(r.strikeoutRate)}  BB=${show(r.walkRate)}  HR=${show(r.homeRunRate)}  GB=${show(r.groundBallRate)}`;
}
