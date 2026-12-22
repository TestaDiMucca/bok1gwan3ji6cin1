import type { PublicValue } from '#models/public-value';
import type { DatabaseSync } from 'node:sqlite';
import type { MetricCounts, SummaryPayload } from '../summaries/summary-model.ts';
import { emptySummary, mergeSummary } from '../summaries/summary-model.ts';
import { parkSeason } from './park-factors.ts';

export const publicWarPolicy = {
  version: 'public-war-v1',
  // Convert runs to wins and scale replacement credit by actual role exposure.
  runsPerWin: 10,
  replacementRuns: 20,
  replacementPA: 600,
  replacementIP: 180,
  // Linear weights in runs relative to an out.
  batting: {
    single: 0.47,
    double: 0.78,
    triple: 1.09,
    homeRun: 1.4,
    walk: 0.33,
    hitByPitch: 0.33,
    out: -0.27,
    steal: 0.2,
    caught: -0.4,
  },
  // Pitching uses home runs, walks, hit batters and strikeouts.
  pitching: { homeRun: 13, walk: 3, hitByPitch: 3, strikeout: -2 },
  // Shrink error-based estimates toward league performance at low opportunity counts.
  fielding: { runsPerOut: 0.48, errorRuns: 0.75, priorChances: 100, minimumOaa: 30 },
  // Runs per 162 full defensive games, prorated by outs or DH appearances.
  position: {
    C: 12.5,
    SS: 7.5,
    '2B': 2.5,
    '3B': 2.5,
    CF: 2.5,
    LF: -7.5,
    RF: -7.5,
    '1B': -12.5,
    DH: -17.5,
  },
} as const;

type Exposure = {
  obpN: number;
  obpD: number;
  slgN: number;
  slgD: number;
  expectedObp: number;
  expectedSlg: number;
  valid: boolean;
  provisional: boolean;
  era: { earned: number; expected: number; valid: boolean; provisional: boolean };
};
type Field = {
  coveredGames?: number;
  coveredChances?: number;
  coveredErrors?: number;
  fieldOuts?: number;
  po?: number;
  assists?: number;
  errors?: number;
  opportunities?: number;
  expectedOuts?: number;
  recordedOuts?: number;
  referenceGames?: number;
  g?: number;
};
type Role = { games: number; known: number; dh: number };
type Entry = {
  summary: SummaryPayload;
  fields: Map<string, Field>;
  role: Role;
  exposure: Exposure;
};
const blankExposure = (): Exposure => ({
  obpN: 0,
  obpD: 0,
  slgN: 0,
  slgD: 0,
  expectedObp: 0,
  expectedSlg: 0,
  valid: true,
  provisional: false,
  era: { earned: 0, expected: 0, valid: true, provisional: false },
});
const n = (b: MetricCounts, k: keyof MetricCounts) => b[k] ?? 0;
function complete(b: MetricCounts, missing: MetricCounts, keys: (keyof MetricCounts)[]) {
  return keys.every((k) => !missing[k] && b[k] !== undefined);
}
function battingRuns(b: MetricCounts) {
  const w = publicWarPolicy.batting;
  const singles = n(b, 'h') - n(b, 'doubles') - n(b, 'triples') - n(b, 'hr');
  return (
    singles * w.single +
    n(b, 'doubles') * w.double +
    n(b, 'triples') * w.triple +
    n(b, 'hr') * w.homeRun +
    n(b, 'bb') * w.walk +
    n(b, 'hbp') * w.hitByPitch +
    (n(b, 'pa') - n(b, 'h') - n(b, 'bb') - n(b, 'hbp')) * w.out +
    n(b, 'sb') * w.steal +
    n(b, 'cs') * w.caught
  );
}
function pitchRuns(b: MetricCounts) {
  const w = publicWarPolicy.pitching;
  return (
    n(b, 'hr') * w.homeRun +
    n(b, 'bb') * w.walk +
    n(b, 'hbp') * w.hitByPitch +
    n(b, 'so') * w.strikeout
  );
}
function mergeExposure(a: Exposure, b: Exposure) {
  for (const k of ['obpN', 'obpD', 'slgN', 'slgD', 'expectedObp', 'expectedSlg'] as const)
    a[k] += b[k];
  a.valid &&= b.valid;
  a.provisional ||= b.provisional;
  a.era.earned += b.era.earned;
  a.era.expected += b.era.expected;
  a.era.valid &&= b.era.valid;
  a.era.provisional ||= b.era.provisional;
}
function eraPlus(e: Exposure) {
  return e.era.valid && e.era.earned > 0 && e.era.expected > 0
    ? (100 * e.era.expected) / e.era.earned
    : null;
}
function opsPlus(e: Exposure) {
  if (!e.valid || !e.obpD || !e.slgD || !e.expectedObp || !e.expectedSlg) return null;
  return (
    100 *
    (e.obpN / e.obpD / (e.expectedObp / e.obpD) + e.slgN / e.slgD / (e.expectedSlg / e.slgD) - 1)
  );
}

/** Calculate public values from recorded season aggregates, independent of scouting. */
type SeasonValues = Map<string, { value: PublicValue; exposure: Exposure }>;
const cache = new WeakMap<DatabaseSync, { revision: number; values: Map<string, SeasonValues> }>();
export function publicSeasonValues(db: DatabaseSync, season: string, team?: string): SeasonValues {
  const revision = Number(
    db.prepare('SELECT revision FROM stats_progress WHERE singleton=1').get()?.revision ?? 0,
  );
  let state = cache.get(db);
  if (!state || state.revision !== revision) {
    state = { revision, values: new Map() };
    cache.set(db, state);
  }
  const key = JSON.stringify([season, team]);
  const previous = state.values.get(key);
  if (previous) return previous;
  const result = calculateSeasonValues(db, season, team);
  if (state.values.size >= 32) state.values.delete(state.values.keys().next().value!);
  state.values.set(key, result);
  return result;
}

function calculateSeasonValues(db: DatabaseSync, season: string, team?: string): SeasonValues {
  const park = parkSeason(db, season);
  const { entries, baseline } = readEntries(db, season, team);
  const fieldLeague = readFieldsAndRoles(db, season, team, entries);
  readExposures(db, season, team, entries, park);
  readPitchingExposures(db, season, team, entries, park, baseline);
  return new Map([...entries].map(([id, e]) => [id, evaluateEntry(e, baseline, fieldLeague)]));
}

type Baseline = {
  batRuns: number;
  pa: number;
  pitch: number;
  ip: number;
  earned: number;
  earnedOuts: number;
  earnedValid: boolean;
};
type FieldLeague = Map<string, { chances: number; errors: number }>;
function readEntries(db: DatabaseSync, season: string, team?: string) {
  const all = db
    .prepare(
      `SELECT player_id,team_id,batting,pitching,batting_missing,pitching_missing
    FROM stats_player_totals WHERE season_id=? AND phase='regular'`,
    )
    .all(season);
  const entries = new Map<string, Entry>();
  let batRuns = 0,
    pa = 0,
    pitch = 0,
    ip = 0,
    earned = 0,
    earnedOuts = 0,
    earnedValid = true;
  for (const row of all) {
    const s: SummaryPayload = {
      batting: JSON.parse(String(row.batting)),
      pitching: JSON.parse(String(row.pitching)),
      battingMissing: JSON.parse(String(row.batting_missing)),
      pitchingMissing: JSON.parse(String(row.pitching_missing)),
    };
    const b = s.batting,
      p = s.pitching;
    if (n(p, 'g')) {
      if (!complete(p, s.pitchingMissing, ['outs', 'er'])) earnedValid = false;
      else {
        earned += n(p, 'er');
        earnedOuts += n(p, 'outs');
      }
    }
    if (
      n(b, 'g') &&
      complete(b, s.battingMissing, [
        'pa',
        'h',
        'doubles',
        'triples',
        'hr',
        'bb',
        'hbp',
        'sb',
        'cs',
      ])
    ) {
      batRuns += battingRuns(b);
      pa += n(b, 'pa');
    }
    if (n(p, 'outs') && complete(p, s.pitchingMissing, ['outs', 'hr', 'bb', 'hbp', 'so'])) {
      pitch += pitchRuns(p);
      ip += n(p, 'outs') / 3;
    }
    if (team && row.team_id !== team) continue;
    const id = String(row.player_id);
    const e = entries.get(id) ?? {
      summary: emptySummary(),
      fields: new Map(),
      role: { games: 0, known: 0, dh: 0 },
      exposure: blankExposure(),
    };
    mergeSummary(e.summary, s);
    entries.set(id, e);
  }
  return { entries, baseline: { batRuns, pa, pitch, ip, earned, earnedOuts, earnedValid } };
}

function readPitchingExposures(
  db: DatabaseSync,
  season: string,
  team: string | undefined,
  entries: Map<string, Entry>,
  park: ReturnType<typeof parkSeason>,
  baseline: Baseline,
) {
  const seen = new Map<string, number>();
  for (const row of db.prepare('SELECT * FROM park_pitcher_stats WHERE season_id=?').all(season)) {
    if (team && row.team_id !== team) continue;
    const id = String(row.player_id),
      entry = entries.get(id);
    if (!entry) continue;
    const p = JSON.parse(String(row.pitching)) as MetricCounts;
    const missing = JSON.parse(String(row.missing)) as MetricCounts;
    seen.set(id, (seen.get(id) ?? 0) + n(p, 'g'));
    const factor = park.factors
      .get(park.key(String(row.park_id), Number(row.revision)))
      ?.find((f) => f.metric === 'runs');
    const era = entry.exposure.era;
    if (
      !complete(p, missing, ['outs', 'er']) ||
      !baseline.earnedValid ||
      !baseline.earnedOuts ||
      !baseline.earned ||
      factor?.factor == null
    ) {
      era.valid = false;
      continue;
    }
    era.earned += n(p, 'er');
    era.expected += (n(p, 'outs') * (baseline.earned / baseline.earnedOuts) * factor.factor) / 100;
    era.provisional ||= factor.provisional || park.incomplete;
  }
  for (const [id, entry] of entries)
    if ((seen.get(id) ?? 0) !== n(entry.summary.pitching, 'g')) entry.exposure.era.valid = false;
}

function readFieldsAndRoles(
  db: DatabaseSync,
  season: string,
  team: string | undefined,
  entries: Map<string, Entry>,
): FieldLeague {
  const fieldRows = db
    .prepare(
      `SELECT player_id,team_id,position,counts FROM stats_fielding_totals
    WHERE season_id=? AND phase='regular' AND player_id<>'' AND position NOT IN ('ALL','P','DH')`,
    )
    .all(season);
  const fieldLeague = new Map<string, { chances: number; errors: number }>();
  for (const row of fieldRows) {
    const f = JSON.parse(String(row.counts)) as Field,
      pos = String(row.position);
    const l = fieldLeague.get(pos) ?? { chances: 0, errors: 0 };
    l.chances += (f.po ?? 0) + (f.assists ?? 0) + (f.errors ?? 0);
    l.errors += f.errors ?? 0;
    fieldLeague.set(pos, l);
    if (team && row.team_id !== team) continue;
    const e = entries.get(String(row.player_id));
    if (!e) continue;
    const previous = e.fields.get(pos) ?? {};
    for (const [k, v] of Object.entries(f))
      previous[k as keyof Field] = (previous[k as keyof Field] ?? 0) + v;
    e.fields.set(pos, previous);
  }
  readCoverage(db, season, team, entries);
  readRoles(db, season, team, entries);
  return fieldLeague;
}

function readCoverage(
  db: DatabaseSync,
  season: string,
  team: string | undefined,
  entries: Map<string, Entry>,
) {
  for (const row of db
    .prepare('SELECT * FROM public_field_coverage WHERE season_id=?')
    .all(season)) {
    if (team && row.team_id !== team) continue;
    const f = entries.get(String(row.player_id))?.fields.get(String(row.position));
    if (!f) continue;
    f.coveredGames = (f.coveredGames ?? 0) + Number(row.games);
    f.coveredChances = (f.coveredChances ?? 0) + Number(row.chances);
    f.coveredErrors = (f.coveredErrors ?? 0) + Number(row.errors);
  }
}
function readRoles(
  db: DatabaseSync,
  season: string,
  team: string | undefined,
  entries: Map<string, Entry>,
) {
  for (const row of db.prepare('SELECT * FROM public_role_stats WHERE season_id=?').all(season)) {
    if (team && row.team_id !== team) continue;
    const e = entries.get(String(row.player_id));
    if (!e) continue;
    e.role.games += Number(row.games);
    e.role.known += Number(row.known_games);
    e.role.dh += Number(row.dh_games);
  }
}
function readExposures(
  db: DatabaseSync,
  season: string,
  team: string | undefined,
  entries: Map<string, Entry>,
  park: ReturnType<typeof parkSeason>,
) {
  const seen = new Map<string, number>();
  for (const row of db.prepare('SELECT * FROM park_player_stats WHERE season_id=?').all(season)) {
    if (team && row.team_id !== team) continue;
    const id = String(row.player_id),
      e = entries.get(id);
    if (!e) continue;
    const b = JSON.parse(String(row.batting)) as MetricCounts,
      m = JSON.parse(String(row.missing)) as MetricCounts;
    seen.set(id, (seen.get(id) ?? 0) + n(b, 'g'));
    addExposure(e, b, m, park, String(row.park_id), Number(row.revision));
  }
  for (const [id, e] of entries)
    if ((seen.get(id) ?? 0) !== n(e.summary.batting, 'g')) e.exposure.valid = false;
}

function addExposure(
  e: Entry,
  b: MetricCounts,
  m: MetricCounts,
  park: ReturnType<typeof parkSeason>,
  parkId: string,
  revision: number,
) {
  const f = park.factors.get(park.key(parkId, revision));
  const obp = f?.find((x) => x.metric === 'obp'),
    slg = f?.find((x) => x.metric === 'slg');
  if (
    !complete(b, m, ['ab', 'h', 'bb', 'hbp', 'sf', 'tb']) ||
    obp?.factor == null ||
    slg?.factor == null ||
    !park.league.obp?.d ||
    !park.league.slg?.d
  ) {
    e.exposure.valid = false;
    return;
  }
  const od = n(b, 'ab') + n(b, 'bb') + n(b, 'hbp') + n(b, 'sf'),
    sd = n(b, 'ab');
  const x = e.exposure;
  x.obpN += n(b, 'h') + n(b, 'bb') + n(b, 'hbp');
  x.obpD += od;
  x.slgN += n(b, 'tb');
  x.slgD += sd;
  x.expectedObp += (((od * park.league.obp.n) / park.league.obp.d) * obp.factor) / 100;
  x.expectedSlg += (((sd * park.league.slg.n) / park.league.slg.d) * slg.factor) / 100;
  x.provisional ||= obp.provisional || slg.provisional || park.incomplete;
}

function evaluateEntry(e: Entry, baseline: Baseline, fieldLeague: FieldLeague) {
  const w = publicWarPolicy;
  const batting = battingValue(e.summary, baseline);
  const pitching = pitchingValue(e.summary, baseline);
  const { fielding, position } = fieldingValue(e, fieldLeague);
  const components = [batting, pitching, fielding, position];
  const total = components.every((v) => v !== null)
    ? components.reduce<number>((a, v) => a + v!, 0)
    : null;
  return {
    value: {
      opsPlus: opsPlus(e.exposure),
      eraPlus: eraPlus(e.exposure),
      eraPlusProvisional: e.exposure.era.provisional,
      provisional: e.exposure.provisional,
      war: { batting, pitching, fielding, position, total, version: w.version },
    },
    exposure: e.exposure,
  };
}

function battingValue(s: SummaryPayload, baseline: Baseline): number | null {
  const b = s.batting,
    w = publicWarPolicy;
  if (!n(b, 'g')) return 0;
  if (
    !baseline.pa ||
    !complete(b, s.battingMissing, ['pa', 'h', 'doubles', 'triples', 'hr', 'bb', 'hbp', 'sb', 'cs'])
  )
    return null;
  return (
    (battingRuns(b) -
      (baseline.batRuns / baseline.pa) * n(b, 'pa') +
      (w.replacementRuns * n(b, 'pa')) / w.replacementPA) /
    w.runsPerWin
  );
}
function pitchingValue(s: SummaryPayload, baseline: Baseline): number | null {
  const p = s.pitching,
    w = publicWarPolicy;
  if (!n(p, 'g')) return 0;
  if (!baseline.ip || !complete(p, s.pitchingMissing, ['outs', 'hr', 'bb', 'hbp', 'so']))
    return null;
  const ip = n(p, 'outs') / 3;
  return (
    (((baseline.pitch / baseline.ip) * ip - pitchRuns(p)) / 9 +
      (w.replacementRuns * ip) / w.replacementIP) /
    w.runsPerWin
  );
}
function fieldingValue(e: Entry, fieldLeague: FieldLeague) {
  const w = publicWarPolicy;
  if (
    !e.role.games ||
    e.role.games < Math.max(n(e.summary.batting, 'g'), n(e.summary.pitching, 'g')) ||
    e.role.known !== e.role.games
  )
    return { fielding: null, position: null };
  let fieldRuns = 0,
    positionRuns = (w.position.DH * e.role.dh) / 162,
    validPosition = true;
  for (const [pos, f] of e.fields) {
    fieldRuns += fieldingRuns(pos, f, fieldLeague);
    const weight = w.position[pos as keyof typeof w.position];
    if (weight === undefined) validPosition = false;
    else positionRuns += (weight * (f.fieldOuts ?? 0)) / 1458;
  }
  return {
    fielding: fieldRuns / w.runsPerWin,
    position: validPosition ? positionRuns / w.runsPerWin : null,
  };
}
function fieldingRuns(pos: string, f: Field, fieldLeague: FieldLeague) {
  const w = publicWarPolicy.fielding;
  const chances = (f.po ?? 0) + (f.assists ?? 0) + (f.errors ?? 0);
  const useOaa =
    (f.opportunities ?? 0) >= w.minimumOaa && f.referenceGames === f.g && f.coveredGames === f.g;
  const oaa = useOaa ? ((f.recordedOuts ?? 0) - (f.expectedOuts ?? 0)) * w.runsPerOut : 0;
  const remaining = Math.max(0, chances - (useOaa ? (f.coveredChances ?? 0) : 0));
  const errors = Math.max(0, (f.errors ?? 0) - (useOaa ? (f.coveredErrors ?? 0) : 0));
  const league = fieldLeague.get(pos);
  const expected = league?.chances ? (league.errors / league.chances) * remaining : 0;
  return oaa + (w.errorRuns * (expected - errors) * remaining) / (remaining + w.priorChances);
}

export function combinePublicValues(
  values: readonly { value: PublicValue; exposure: Exposure }[],
): PublicValue {
  const exposure = blankExposure();
  for (const item of values) mergeExposure(exposure, item.exposure);
  const versions = [...new Set(values.map((item) => item.value.war.version))];
  const component = (key: 'batting' | 'pitching' | 'fielding' | 'position' | 'total') =>
    versions.length > 1 || values.some((v) => v.value.war[key] === null)
      ? null
      : values.reduce((n, v) => n + v.value.war[key]!, 0);
  return {
    opsPlus: opsPlus(exposure),
    eraPlus: eraPlus(exposure),
    eraPlusProvisional: exposure.era.provisional,
    provisional: exposure.provisional,
    ...(versions.length > 1 && { incompatibleWarVersions: versions }),
    war: {
      batting: component('batting'),
      pitching: component('pitching'),
      fielding: component('fielding'),
      position: component('position'),
      total: component('total'),
      version: versions.length === 1 ? versions[0] : publicWarPolicy.version,
    },
  };
}

export function unavailablePublicValue() {
  const exposure = { ...blankExposure(), valid: false };
  exposure.era.valid = false;
  const value: PublicValue = {
    opsPlus: null,
    eraPlus: null,
    eraPlusProvisional: false,
    provisional: false,
    war: {
      batting: null,
      pitching: null,
      fielding: null,
      position: null,
      total: null,
      version: publicWarPolicy.version,
    },
  };
  return { value, exposure };
}

export function readPublicValues(db: DatabaseSync, seasons: readonly string[], team?: string) {
  const byPlayer = new Map<
    string,
    ReturnType<typeof publicSeasonValues> extends Map<string, infer V> ? V[] : never
  >();
  for (const season of seasons)
    for (const [id, entry] of publicSeasonValues(db, season, team)) {
      const values = byPlayer.get(id) ?? [];
      values.push(entry);
      byPlayer.set(id, values);
    }
  return new Map([...byPlayer].map(([id, values]) => [id, combinePublicValues(values)]));
}
