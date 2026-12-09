import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import type { LeagueTuningId } from '#data/simulation/league-tuning';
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
    'traditional-extras': { type: 'boolean' },
  },
});
const seeds = (values.seed ?? ['2025', '4117']).map(Number);
if (seeds.some((seed) => !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff))
  throw new Error('Use unsigned 32-bit seeds.');
if (!['both', 'dh', 'non-dh'].includes(values.rules))
  throw new Error('Use --rules dh, non-dh, or both.');
const modes = values.rules === 'both' ? [true, false] : [values.rules === 'dh'];
const profiles = ['standard-v7', currentSeasonEngine.tuningProfile] as const;
const selected = profiles.filter((profile) => !values.profile || values.profile.includes(profile));
if (values.profile?.some((profile) => !selected.some((candidate) => candidate === profile))) {
  throw new Error(`Choose a profile from ${profiles.join(', ')}.`);
}
for (const seed of seeds) {
  for (const designatedHitter of modes) {
    for (const profile of selected) {
      console.log(JSON.stringify(await calibrate(seed, designatedHitter, profile)));
    }
  }
}

async function calibrate(seed: number, designatedHitter: boolean, profile: LeagueTuningId) {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-calibration-'));
  try {
    using db = openLeagueDatabase(directory);
    initializeLeague(db, { seed, preset: values.short ? 'short' : 'full' });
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
      signal: new AbortController().signal,
      slatePauseMs: 0,
      tuningOverride: profile,
      now: () => tick++,
      acceleratedBatchSize: 96,
    });
    const summary = summarizeCalibration(db);
    if (summary.games !== games)
      throw new Error(`Expected ${games} completed fixtures, found ${summary.games}.`);
    return {
      seed,
      designatedHitter,
      automaticRunner: rules.regularSeasonAutomaticRunner,
      profile,
      ...summary,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
