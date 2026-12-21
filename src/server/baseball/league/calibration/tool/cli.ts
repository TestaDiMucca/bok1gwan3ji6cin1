import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { leagueTuningProfiles, type LeagueTuningId } from '#data/simulation/league-tuning';
import { currentSeasonEngine } from '#data/simulation/season-engine';
import { calibrationRuns, runKey, type CalibrationConfig } from './config.ts';
import { comparisonReport, summaryLine, type CalibrationResult } from './report.ts';
import { runCalibration } from './run.ts';
import {
  ensureRunDirectory,
  lockOutput,
  readJson,
  sourceFingerprint,
  writeJson,
} from './storage.ts';
import { parseOverrides } from './tuning.ts';

const help = `Usage
  npm run calibrate -- [options]
  npm run calibrate -- --resume calibration/<run>

Options
  --mode screen|full       Fixed fixtures or league progression (default full)
  --seed N                 Repeat for multiple seeds (default 2025 and 4117)
  --profile ID             Repeat for multiple profiles (default standard-v16 and standard-v17)
  --set PATH=NUMBER        Adjust a numeric field in the last profile for a paired run
  --rules dh|non-dh|both     Playing rules (default both)
  --screen-games N         Fixed games per screen run (default 30)
  --short                  Use a short league schedule in full mode
  --traditional-extras     Disable the regular-season automatic runner
  --matrix                 Run the five differentiation variants
  --no-quirk-ratings       Disable quirk rating changes in every variant
  --no-pitch-diagnostics   Omit pitch groups to reduce overhead
  --verify                 Replay every game (default checks the first and last)
  --output DIR             Write to a new directory (default calibration/<run>)
  --resume DIR             Continue a saved run with its original settings
  --help                   Show this help

Screen mode freezes fixtures before play. Use full mode for workload, roster and
other league-state effects. Configured runs disable quirks and modifiers.
Available profiles
  ${Object.keys(leagueTuningProfiles).join(', ')}
`;

const options = {
  mode: { type: 'string' },
  seed: { type: 'string', multiple: true },
  profile: { type: 'string', multiple: true },
  set: { type: 'string', multiple: true },
  rules: { type: 'string' },
  'screen-games': { type: 'string' },
  short: { type: 'boolean' },
  'traditional-extras': { type: 'boolean' },
  matrix: { type: 'boolean' },
  'pitch-diagnostics': { type: 'boolean' },
  'no-pitch-diagnostics': { type: 'boolean' },
  'no-modifiers': { type: 'boolean' },
  'no-quirks': { type: 'boolean' },
  'no-quirk-ratings': { type: 'boolean' },
  verify: { type: 'boolean' },
  output: { type: 'string' },
  resume: { type: 'string' },
  help: { type: 'boolean' },
} as const;

type Values = ReturnType<typeof parseOptions>;

function parseOptions() {
  return parseArgs({ options }).values;
}

function integer(value: string, max: number, label: string, min = 0) {
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < min || parsed > max)
    throw new Error(`Use ${label} between ${min} and ${max}.`);
  return parsed;
}

function modeAndRules(values: Values) {
  const mode = values.mode ?? 'full';
  const rules = values.rules ?? 'both';
  if (mode !== 'screen' && mode !== 'full') throw new Error('Use --mode screen or full.');
  if (rules !== 'dh' && rules !== 'non-dh' && rules !== 'both')
    throw new Error('Use --rules dh, non-dh, or both.');
  if (values.short && mode !== 'full') throw new Error('Use --short with full mode.');
  if (values['screen-games'] && mode !== 'screen')
    throw new Error('Use --screen-games with screen mode.');
  if (values['pitch-diagnostics'] && values['no-pitch-diagnostics'])
    throw new Error('Choose one pitch diagnostics option.');
  return { mode, rules } as const;
}

function configFor(values: Values, sourceHash: string): CalibrationConfig {
  const { mode, rules } = modeAndRules(values);
  const profiles =
    values.profile ?? (values.matrix ? ['differentiation-v1'] : ['standard-v16', 'standard-v17']);
  for (const profile of profiles)
    if (!Object.hasOwn(leagueTuningProfiles, profile))
      throw new Error(`Unknown profile ${profile}.`);
  const seeds = (values.seed ?? ['2025', '4117']).map((seed) =>
    integer(seed, 0xffffffff, 'a seed'),
  );
  const overrides = parseOverrides(values.set ?? [], profiles.at(-1) as LeagueTuningId);
  return {
    mode,
    rules,
    seeds: [...new Set(seeds)],
    profiles: [...new Set(profiles)] as LeagueTuningId[],
    short: Boolean(values.short),
    screenGames: integer(values['screen-games'] ?? '30', 100000, 'the game count', 1),
    traditionalExtras: Boolean(values['traditional-extras']),
    pitchDiagnostics: !values['no-pitch-diagnostics'],
    verify: Boolean(values.verify),
    matrix: Boolean(values.matrix),
    sourceHash,
    noQuirkRatings: Boolean(values['no-quirk-ratings']),
    overrides,
    engine: currentSeasonEngine.engine,
    scorer: currentSeasonEngine.scorerVersion,
  };
}

async function main() {
  const values = parseOptions();
  if (values.help) {
    process.stdout.write(help);
    return;
  }
  const sourceHash = sourceFingerprint(process.cwd());
  if (values.resume && Object.keys(values).some((key) => key !== 'resume'))
    throw new Error('Use --resume alone to preserve the saved settings.');
  const directory = resolve(
    values.resume ??
      values.output ??
      join(
        'calibration',
        `run-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`,
      ),
  );
  const configFile = join(directory, 'config.json');
  let config: CalibrationConfig;
  if (values.resume) {
    config = readJson<CalibrationConfig>(configFile);
    if (
      config.sourceHash !== sourceHash ||
      config.engine !== currentSeasonEngine.engine ||
      config.scorer !== currentSeasonEngine.scorerVersion
    )
      throw new Error('The source or engine changed. Start a new calibration run.');
  } else {
    ensureRunDirectory(directory);
    if (readdirSync(directory).length)
      throw new Error('Choose an empty output directory or use --resume.');
    config = configFor(values, sourceHash);
    writeJson(configFile, config);
  }
  const unlock = lockOutput(directory);
  try {
    const results: CalibrationResult[] = [];
    const runs = calibrationRuns(config);
    for (const [index, run] of runs.entries()) {
      const runDirectory = join(directory, 'runs', runKey(run));
      ensureRunDirectory(runDirectory);
      const resultFile = join(runDirectory, 'result.json');
      if (existsSync(resultFile)) {
        results.push(readJson<CalibrationResult>(resultFile));
        continue;
      }
      let lastUpdate = 0;
      const result = await runCalibration(
        runDirectory,
        config,
        run,
        (completed, total) => {
          const now = Date.now();
          if (now - lastUpdate >= 2000 || completed === total) {
            process.stderr.write(
              `[${index + 1}/${runs.length}] ${runKey(run)} ${completed}/${total} games\n`,
            );
            lastUpdate = now;
          }
        },
        join(directory, 'templates'),
      );
      writeJson(resultFile, result);
      results.push(result);
      writeJson(join(directory, 'report.json'), comparisonReport(config, results));
      process.stdout.write(`${summaryLine(result)}\n`);
    }
    writeJson(join(directory, 'report.json'), comparisonReport(config, results));
    process.stdout.write(`Report: ${join(directory, 'report.json')}\n`);
  } finally {
    unlock();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
