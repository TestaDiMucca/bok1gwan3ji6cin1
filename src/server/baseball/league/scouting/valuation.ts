import { scoutingValuation as policy } from '#data/scouting/valuation';
import type { PlayerQuirk } from '#models/differentiation';
import type { CareerTotals, CareerBatting, CareerPitching } from '#models/league/league-stats';
import type { PlayerTraits } from '#models/player-profile';
import type { ScoutingCategory, ScoutingReport } from '#models/scouting';

export interface ScoutingInput {
  readonly playerId: string;
  readonly totals: CareerTotals;
  readonly traits?: PlayerTraits;
  readonly quirks?: readonly PlayerQuirk[];
}
type Categories = Pick<ScoutingReport, 'total' | 'batting' | 'fielding' | 'pitching'>;
type Category = keyof Categories;
export interface ScoutingEvaluation {
  readonly playerId: string;
  readonly public: Categories;
  readonly private: {
    readonly version: string;
    readonly battingWAR: number | null;
    readonly fieldingWAR: number | null;
    readonly pitchingWAR: number | null;
    readonly totalWAR: number | null;
    readonly worthScore: number | null;
    readonly potential: number;
  };
}
interface Component {
  value: number | null;
  qualified: boolean;
}
type Components = Record<Category, Component>;
type Batting = CareerBatting & {
  plateAppearances: number;
  doubles: number;
  triples: number;
  hitByPitch: number;
  stolenBases: number;
  caughtStealing: number;
};
type Pitching = CareerPitching & { homeRunsAllowed: number; hitBatters: number };
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
export function completeBatting(value: CareerBatting | null): value is Batting {
  return Boolean(
    value &&
    [
      value.plateAppearances,
      value.doubles,
      value.triples,
      value.hitByPitch,
      value.stolenBases,
      value.caughtStealing,
    ].every(finite),
  );
}
export function completePitching(value: CareerPitching | null): value is Pitching {
  return Boolean(value && [value.homeRunsAllowed, value.hitBatters].every(finite));
}
function completeFielding(totals: CareerTotals): boolean {
  return (
    totals.fieldingAvailability === 'recorded' &&
    totals.fielding.every((row) => [row.outs, row.putouts, row.assists, row.errors].every(finite))
  );
}
export function battingRuns(b: Batting) {
  const w = policy.batting;
  const singles = b.hits - b.doubles - b.triples - b.homeRuns;
  const outs = b.plateAppearances - b.hits - b.walks - b.hitByPitch;
  return (
    singles * w.single +
    b.doubles * w.double +
    b.triples * w.triple +
    b.homeRuns * w.homeRun +
    b.walks * w.walk +
    b.hitByPitch * w.hitByPitch +
    outs * w.out +
    b.stolenBases * w.stolenBase +
    b.caughtStealing * w.caughtStealing
  );
}
export function pitchingNumerator(p: Pitching) {
  const w = policy.pitching;
  return (
    p.homeRunsAllowed * w.homeRun +
    p.walks * w.walk +
    p.hitBatters * w.hitByPitch +
    p.strikeouts * w.strikeout
  );
}
function fieldingRows(totals: CareerTotals) {
  const positions = new Map<
    string,
    {
      outs: number;
      chances: number;
      errors: number;
      opportunities: number | null;
      oaa: number | null;
      coveredChances: number | null;
      coveredErrors: number | null;
    }
  >();
  for (const row of totals.fielding) {
    const previous = positions.get(row.position) ?? {
      outs: 0,
      chances: 0,
      errors: 0,
      opportunities: 0,
      oaa: 0,
      coveredChances: 0,
      coveredErrors: 0,
    };
    positions.set(row.position, {
      outs: previous.outs + row.outs,
      chances: previous.chances + row.putouts + row.assists + row.errors,
      errors: previous.errors + row.errors,
      opportunities:
        previous.opportunities == null || row.fieldingOpportunities == null
          ? null
          : previous.opportunities + row.fieldingOpportunities,
      oaa:
        previous.oaa == null || row.outsAboveAverage == null
          ? null
          : previous.oaa + row.outsAboveAverage,
      coveredChances:
        previous.coveredChances == null || row.coveredFieldingChances == null
          ? null
          : previous.coveredChances + row.coveredFieldingChances,
      coveredErrors:
        previous.coveredErrors == null || row.coveredFieldingErrors == null
          ? null
          : previous.coveredErrors + row.coveredFieldingErrors,
    });
  }
  return positions;
}
export function leagueBaselines(entries: readonly ScoutingInput[]) {
  let batRuns = 0,
    pa = 0,
    pitchRuns = 0,
    ip = 0;
  const fielding = new Map<string, { errors: number; chances: number }>();
  for (const { totals } of entries) {
    if (completeBatting(totals.batting)) {
      batRuns += battingRuns(totals.batting);
      pa += totals.batting.plateAppearances;
    }
    if (completePitching(totals.pitching)) {
      pitchRuns += pitchingNumerator(totals.pitching);
      ip += totals.pitching.outs / 3;
    }
    if (!completeFielding(totals)) continue;
    for (const [position, row] of fieldingRows(totals)) {
      const previous = fielding.get(position) ?? { errors: 0, chances: 0 };
      fielding.set(position, {
        errors: previous.errors + row.errors,
        chances: previous.chances + row.chances,
      });
    }
  }
  return { batting: pa > 0 ? batRuns / pa : 0, pitching: ip > 0 ? pitchRuns / ip : 0, fielding };
}
type Baselines = ReturnType<typeof leagueBaselines>;
function battingComponent(b: CareerBatting | null, baseline: number): Component {
  if (!b) return { value: 0, qualified: false };
  if (!completeBatting(b)) return { value: null, qualified: false };
  return {
    value:
      (battingRuns(b) -
        baseline * b.plateAppearances +
        (policy.replacementRuns * b.plateAppearances) / policy.replacementPA) /
      policy.runsPerWin,
    qualified: b.plateAppearances >= policy.minimum.battingPA,
  };
}
function pitchingComponent(p: CareerPitching | null, baseline: number): Component {
  if (!p) return { value: 0, qualified: false };
  if (!completePitching(p)) return { value: null, qualified: false };
  const ip = p.outs / 3;
  return {
    value:
      ((baseline * ip - pitchingNumerator(p)) / 9 +
        (policy.replacementRuns * ip) / policy.replacementIP) /
      policy.runsPerWin,
    qualified: p.outs >= policy.minimum.pitchingOuts,
  };
}
function fieldingComponent(totals: CareerTotals, baselines: Baselines['fielding']): Component {
  if (!completeFielding(totals)) return { value: null, qualified: false };
  let runs = 0,
    outs = 0,
    chances = 0;
  const rows = fieldingRows(totals);
  for (const [position, row] of rows) {
    const league = baselines.get(position)!;
    const useOaa =
      row.oaa != null &&
      row.coveredChances != null &&
      row.coveredErrors != null &&
      (row.opportunities ?? 0) >= policy.fielding.minimumOaaOpportunities;
    if (useOaa) runs += row.oaa! * policy.fielding.runsPerOut;
    {
      const chances = Math.max(0, row.chances - (useOaa ? row.coveredChances! : 0));
      const errors = Math.max(0, row.errors - (useOaa ? row.coveredErrors! : 0));
      const expected = league?.chances > 0 ? (league.errors / league.chances) * chances : 0;
      runs +=
        (policy.fielding.errorRuns * (expected - errors) * chances) /
        (chances + policy.fielding.priorChances);
    }
    outs += row.outs;
    chances += row.chances;
  }
  return {
    value: runs / policy.runsPerWin,
    qualified: outs >= policy.minimum.fieldingOuts && chances >= policy.minimum.fieldingChances,
  };
}
function components(totals: CareerTotals, baseline: Baselines): Components {
  const batting = battingComponent(totals.batting, baseline.batting);
  const pitching = pitchingComponent(totals.pitching, baseline.pitching);
  const fielding = fieldingComponent(totals, baseline.fielding);
  const values = [batting, pitching, fielding];
  const total = {
    value: values.every(({ value }) => value !== null)
      ? values.reduce((sum, item) => sum + item.value!, 0)
      : null,
    qualified: values.some(({ qualified }) => qualified),
  };
  return { batting, pitching, fielding, total };
}
function publicCategory(value: Component, cohort: readonly number[]): ScoutingCategory {
  if (value.value === null) return { status: 'unavailable' };
  if (!value.qualified || cohort.length < policy.minimum.peers) return { status: 'insufficient' };
  const key = (n: number) => Math.round(n * policy.tiePrecision);
  const score = key(value.value);
  const lower = cohort.filter((n) => key(n) < score).length;
  const equal = cohort.filter((n) => key(n) === score).length;
  const percentile = (100 * (lower + 0.5 * (equal - 1))) / (cohort.length - 1);
  const grade = policy.gradeBins.find(({ minimum }) => percentile >= minimum)!.grade;
  return { status: 'ready', percentile: Math.round(percentile), grade };
}
function potential(input: ScoutingInput) {
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
  const traits = ['strength', 'speed', 'reads', 'composure'] as const;
  const neutral = (value: unknown) => (finite(value) ? value : 0);
  const mean =
    traits.reduce((sum, key) => sum + clamp(neutral(input.traits?.[key]), -1, 1), 0) /
    traits.length;
  const quirks = (input.quirks ?? []).reduce(
    (sum, quirk) =>
      sum +
      (policy.quirkWeights[quirk.key] ?? 0) * neutral(quirk.strength) * policy.potential.quirkScale,
    0,
  );
  return clamp(
    policy.potential.neutral +
      mean * policy.potential.traitScale +
      clamp(quirks, -policy.potential.maximumQuirk, policy.potential.maximumQuirk),
    0,
    100,
  );
}
/** Inputs contain one accumulated row per person in one league's current regular season. */
export function evaluateScouting(entries: readonly ScoutingInput[]): ScoutingEvaluation[] {
  const baseline = leagueBaselines(entries);
  const evaluated = entries.map((input) => ({
    input,
    components: components(input.totals, baseline),
  }));
  const keys = ['total', 'batting', 'fielding', 'pitching'] as const;
  const cohorts = Object.fromEntries(
    keys.map((key) => [
      key,
      evaluated
        .map((row) => row.components[key])
        .filter((value) => value.qualified && value.value !== null)
        .map((value) => value.value!),
    ]),
  ) as Record<Category, number[]>;
  return evaluated.map(({ input, components: values }) => {
    const report = Object.fromEntries(
      keys.map((key) => [key, publicCategory(values[key], cohorts[key])]),
    ) as unknown as Categories;
    return {
      playerId: input.playerId,
      public: report,
      private: {
        version: policy.version,
        battingWAR: values.batting.value,
        fieldingWAR: values.fielding.value,
        pitchingWAR: values.pitching.value,
        totalWAR: values.total.value,
        worthScore:
          report.total.status === 'ready'
            ? Math.round(100 * Math.max(0, values.total.value!))
            : null,
        potential: potential(input),
      },
    };
  });
}
