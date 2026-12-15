import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import { openLeagueDatabase } from '#server/storage/database';
import { summarizeCalibration } from './calibration-stats.ts';
import { initializeLeague, readSeason } from '#server/league/repository';
import { regularScheduleLength } from '#server/league/scheduling/schedule-repository';
import { fastForwardLeague } from '#server/league/running/slate-runner';

const { values } = parseArgs({
  options: {
    seed: { type: 'string', multiple: true },
    rules: { type: 'string', default: 'both' },
    short: { type: 'boolean' },
    profile: { type: 'string', multiple: true },
    matrix: { type: 'boolean' },
    'no-modifiers': { type: 'boolean' },
    'no-quirks': { type: 'boolean' },
    'no-quirk-ratings': { type: 'boolean' },
    'traditional-extras': { type: 'boolean' },
    'pitch-diagnostics': { type: 'boolean' },
  },
});
const seeds = (values.seed ?? ['2025', '4117']).map(Number);
if (seeds.some((seed) => !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff))
  throw new Error('Use unsigned 32-bit seeds.');
if (!['both', 'dh', 'non-dh'].includes(values.rules))
  throw new Error('Use --rules dh, non-dh, or both.');
const modes = values.rules === 'both' ? [true, false] : [values.rules === 'dh'];
const profiles = [
  ...new Set<LeagueTuningId>([
    'standard-v7',
    'standard-v8',
    'standard-v9',
    currentSeasonEngine.tuningProfile,
    'differentiation-v1',
  'standard-v16',
  'standard-v17',
  'pitch-study-a',
  'pitch-study-b',
  'pitch-study-c',
  ]),
];
const requested = values.profile ?? (values.matrix ? ['differentiation-v1'] : undefined);
const selected = profiles.filter((profile) => !requested || requested.includes(profile));
if (values.profile?.some((profile) => !selected.some((candidate) => candidate === profile))) {
  throw new Error(`Choose a profile from ${profiles.join(', ')}.`);
}
for (const seed of seeds) {
  for (const designatedHitter of modes) {
    for (const profile of selected) {
      for (const mode of values.matrix
        ? (['off', 'modifiers', 'quirks', 'combined', 'control'] as const)
        : (['configured'] as const)) {
        console.log(JSON.stringify(await calibrate(seed, designatedHitter, profile, mode)));
      }
    }
  }
}

async function calibrate(
  seed: number,
  designatedHitter: boolean,
  profile: LeagueTuningId,
  mode: 'off' | 'modifiers' | 'quirks' | 'combined' | 'control' | 'configured',
) {
  const enabled = leagueTuningProfiles[profile].differentiation;
  const differentiation = {
    modifiers:
      enabled?.modifiers === true &&
      (mode === 'configured'
        ? !values['no-modifiers']
        : mode === 'modifiers' || mode === 'combined'),
    quirks:
      enabled?.quirks === true &&
      (mode === 'configured' ? !values['no-quirks'] : mode === 'quirks' || mode === 'combined'),
  };
  const quirkRatings = mode !== 'control' && !values['no-quirk-ratings'];
  const started = performance.now();
  const directory = mkdtempSync(join(tmpdir(), 'baseball-calibration-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, {
      seed,
      preset: values.short ? 'short' : 'full',
      quirkRatings,
    });
    if (!differentiation.quirks && !quirkRatings) {
      // Keep the calibration roster and its supporting staff and parks free of quirks.
      db.exec(`
        UPDATE players SET player=json_remove(player,'$.quirks','$.quirkGeneration','$.pepTalk');
        UPDATE managers SET quirks=NULL;
        UPDATE world_parks SET quirks='[]';
      `);
    }
    const season = readSeason(db)!;
    const rules = {
      ...JSON.parse(season.rules),
      designatedHitter,
      ...(values['traditional-extras'] && { regularSeasonAutomaticRunner: false }),
    };
    db.prepare('UPDATE seasons SET rules=? WHERE id=?').run(JSON.stringify(rules), season.id);
    const slate = regularScheduleLength(db, season.id);
    let tick = Date.UTC(2025, 2, 27);
    const games = await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: season.leagueId,
      limit: { kind: 'through-slate', slate },
      differentiation,
      signal: new AbortController().signal,
      slatePauseMs: 0,
      tuningOverride: profile,
      now: () => tick++,
      acceleratedBatchSize: 96,
    });
    const summary = summarizeCalibration(db, values['pitch-diagnostics']);
    if (summary.games !== games)
      throw new Error(`Expected ${games} completed fixtures, found ${summary.games}.`);
    return {
      seed,
      mode,
      referenceSeason: designatedHitter ? 2025 : 2019,
      durationSeconds: Number(((performance.now() - started) / 1000).toFixed(2)),
      differentiation: { ...differentiation, quirkRatings },
      designatedHitter,
      automaticRunner: rules.regularSeasonAutomaticRunner,
      profile,
      ...summary,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
