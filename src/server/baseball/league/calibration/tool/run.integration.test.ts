import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createCalibrationGameTracker } from '../calibration-stats.ts';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { readSeason } from '#server/baseball/league/repository';
import { regularScheduleLength } from '#server/baseball/league/scheduling/schedule-repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { calibrationRuns, type CalibrationConfig } from './config.ts';
import { comparisonReport } from './report.ts';
import { runCalibration } from './run.ts';

const config: CalibrationConfig = {
  mode: 'full',
  seeds: [2025],
  profiles: ['standard-v16', 'standard-v17'],
  rules: 'dh',
  short: true,
  screenGames: 3,
  traditionalExtras: false,
  pitchDiagnostics: true,
  verify: true,
  matrix: false,
  noQuirkRatings: false,
  overrides: {},
  sourceHash: 'test',
  engine: 9,
  scorer: 5,
};

it('resumes a partially completed league and agrees with replay and a clean run', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'calibration-resume-'));
  const run = calibrationRuns(config)[0];
  try {
    await expect(
      runCalibration(directory, config, run, () => {
        throw new Error('setup complete');
      }),
    ).rejects.toThrow('setup complete');
    {
      using db = openLeagueDatabase(directory);
      const season = readSeason(db)!;
      await expect(
        fastForwardLeague(db, join(directory, 'world.sqlite'), {
          leagueId: season.leagueId,
          limit: { kind: 'through-slate', slate: regularScheduleLength(db, season.id) },
          signal: new AbortController().signal,
          slatePauseMs: 0,
          tuningOverride: run.profile,
          differentiation: { modifiers: false, quirks: false },
          now: () => Date.UTC(2025, 2, 27),
          acceleratedBatchSize: 96,
          observeGame: (id, frozen) => {
            const tracker = createCalibrationGameTracker(frozen, true);
            let events = 0;
            return {
              ...tracker,
              record: (event, before) => {
                if (++events === 120) throw new Error('interrupted');
                tracker.record(event, before);
              },
              finish: () => [
                {
                  sql: 'INSERT INTO calibration_game_metrics VALUES(?,?)',
                  values: [id, JSON.stringify(tracker.finish())],
                },
              ],
            };
          },
        }),
      ).rejects.toThrow('interrupted');
      expect(
        db
          .prepare("SELECT count(*) AS n FROM league_game_runs WHERE status='live' AND cursor>0")
          .get()?.n,
      ).toBeGreaterThan(0);
    }
    const resumed = await runCalibration(directory, config, run, () => {});
    const cleanDirectory = mkdtempSync(join(tmpdir(), 'calibration-clean-'));
    try {
      const clean = await runCalibration(cleanDirectory, config, run, () => {});
      expect(resumed.resumed).toBe(true);
      expect(resumed.verification).toEqual({ mode: 'full', checked: 30 });
      expect(resumed.summary.raw).toEqual(clean.summary.raw);
      expect(resumed.summary.pitchDiagnostics).toEqual(clean.summary.pitchDiagnostics);
    } finally {
      rmSync(cleanDirectory, { recursive: true, force: true });
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('screens fixed fixtures and reports matched profiles with raw counts', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'calibration-screen-'));
  const screen = { ...config, mode: 'screen' as const, short: false };
  try {
    const runs = calibrationRuns(screen);
    const results = [];
    const fixtures: FrozenGame['fixture'][] = [];
    for (const [index, run] of runs.entries()) {
      const path = join(directory, String(index));
      mkdirSync(path);
      const result = await runCalibration(
        path,
        screen,
        run,
        () => {},
        join(directory, 'templates'),
      );
      {
        using db = openLeagueDatabase(path);
        const row = db
          .prepare('SELECT inputs FROM calibration_screen_games ORDER BY game_id LIMIT 1')
          .get()!;
        fixtures.push((JSON.parse(String(row.inputs)) as FrozenGame).fixture);
      }
      const resumed = await runCalibration(path, { ...screen, verify: false }, run, () => {});
      expect(resumed.summary.raw).toEqual(result.summary.raw);
      expect(resumed.verification).toEqual({ mode: 'sample', checked: 2 });
      expect(result.verification).toEqual({ mode: 'full', checked: 3 });
      results.push(result);
    }
    const report = comparisonReport(screen, results);
    expect(fixtures[1]).toEqual(fixtures[0]);
    expect(report.runs[0].raw.plateAppearances).toBeGreaterThan(0);
    expect(
      Object.keys(results[0].summary.pitchDiagnostics!.groups).some((key) =>
        key.startsWith('target/'),
      ),
    ).toBe(true);
    expect(report.comparisons).toHaveLength(1);
    expect(report.comparisons[0].baseline).toBe('2025-dh-standard-v16-configured');
    const quirky = {
      ...results[0],
      differentiation: { ...results[0].differentiation, quirks: true },
    };
    expect(comparisonReport(screen, [quirky]).runs[0].targetDifferences).toBeNull();
    const matrix = comparisonReport({ ...screen, matrix: true, profiles: ['standard-v16'] }, [
      { ...results[0], variant: 'off' },
      { ...results[0], variant: 'modifiers' },
    ]);
    expect(matrix.comparisons).toHaveLength(1);
    const sample = results[0].summary.pitchDiagnostics!;
    const withCalls = {
      ...results[0],
      summary: {
        ...results[0].summary,
        pitchDiagnostics: {
          ...sample,
          total: { ...sample.total, calledStrikes: 20, balls: 40, hitByPitch: 10 },
        },
      },
    };
    expect(comparisonReport(screen, [withCalls]).runs[0].rates.calledStrikeRate).toBeCloseTo(1 / 3);
    expect(report.runs[0].timing).toMatchObject({
      setupMs: expect.any(Number),
      replayMs: expect.any(Number),
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('saves adjusted tuning in full games and compares it with the same profile', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'calibration-adjusted-'));
  const adjustedConfig = {
    ...config,
    profiles: ['standard-v17'] as const,
    overrides: { 'batter.zoneContactRate': 0.82 },
  };
  try {
    const [baseline, candidate] = calibrationRuns(adjustedConfig);
    const first = join(directory, 'baseline');
    const second = join(directory, 'candidate');
    mkdirSync(first);
    mkdirSync(second);
    const results = [
      await runCalibration(first, adjustedConfig, baseline, () => {}, join(directory, 'templates')),
      await runCalibration(
        second,
        adjustedConfig,
        candidate,
        () => {},
        join(directory, 'templates'),
      ),
    ];
    {
      using db = openLeagueDatabase(second);
      const row = db.prepare('SELECT inputs FROM league_game_runs LIMIT 1').get()!;
      expect((JSON.parse(String(row.inputs)) as FrozenGame).tuning.batter.zoneContactRate).toBe(
        0.82,
      );
    }
    expect(comparisonReport(adjustedConfig, results).comparisons).toHaveLength(1);
    expect(results[1].verification).toEqual({ mode: 'full', checked: 30 });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
