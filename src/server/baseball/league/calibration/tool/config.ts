import type { LeagueTuningId } from '#data/simulation/league-tuning';

export interface CalibrationConfig {
  readonly mode: 'full' | 'screen';
  readonly seeds: readonly number[];
  readonly profiles: readonly LeagueTuningId[];
  readonly rules: 'dh' | 'non-dh' | 'both';
  readonly short: boolean;
  readonly screenGames: number;
  readonly traditionalExtras: boolean;
  readonly pitchDiagnostics: boolean;
  readonly verify: boolean;
  readonly matrix: boolean;
  readonly noQuirkRatings: boolean;
  readonly overrides: Readonly<Record<string, number>>;
  readonly sourceHash: string;
  readonly engine: number;
  readonly scorer: number;
}

export interface CalibrationRun {
  readonly seed: number;
  readonly profile: LeagueTuningId;
  readonly designatedHitter: boolean;
  readonly variant: 'configured' | 'off' | 'modifiers' | 'quirks' | 'combined' | 'control';
  readonly adjusted?: boolean;
}

export function calibrationRuns(config: CalibrationConfig): CalibrationRun[] {
  const rules = config.rules === 'both' ? [true, false] : [config.rules === 'dh'];
  const variants: CalibrationRun['variant'][] = config.matrix
    ? ['off', 'modifiers', 'quirks', 'combined', 'control']
    : ['configured'];
  return config.seeds.flatMap((seed) =>
    rules.flatMap((designatedHitter) =>
      config.profiles.flatMap((profile) =>
        variants.flatMap((variant) => {
          const run: CalibrationRun = { seed, designatedHitter, profile, variant };
          return Object.keys(config.overrides).length && profile === config.profiles.at(-1)
            ? [run, { ...run, adjusted: true }]
            : [run];
        }),
      ),
    ),
  );
}

export function runKey(run: CalibrationRun) {
  return [
    run.seed,
    run.designatedHitter ? 'dh' : 'non-dh',
    run.profile,
    run.variant,
    ...(run.adjusted ? ['adjusted'] : []),
  ].join('-');
}

export function runSwitches(run: CalibrationRun, config: CalibrationConfig) {
  return {
    modifiers: run.variant === 'modifiers' || run.variant === 'combined',
    quirks: run.variant === 'quirks' || run.variant === 'combined',
    quirkRatings:
      !config.noQuirkRatings && run.variant !== 'control' && run.variant !== 'configured',
  };
}
