import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { leagueTuningProfiles } from '#data/simulation/league-tuning';
import { createPlayback, type FrozenGame } from '#server/baseball/simulation/games/playback';
import { freezeGame, frozenParkContext } from '#server/baseball/league/analysis/freeze-game';
import { managerMoveCredits } from '#server/baseball/league/managers/move-credits';
import {
  initializeLeague,
  readCurrentSeasons,
  readSeason,
} from '#server/baseball/league/repository';
import { regularScheduleLength } from '#server/baseball/league/scheduling/schedule-repository';
import { fastForwardLeague } from '#server/baseball/league/running/slate-runner';
import { inTransaction, openLeagueDatabase } from '#server/infrastructure/storage/database';
import {
  createCalibrationGameTracker,
  replayCalibrationGame,
  summarizeCalibration,
  summarizeCalibrationRows,
  type CalibrationRow,
} from '../calibration-stats.ts';
import { runSwitches, type CalibrationConfig, type CalibrationRun } from './config.ts';
import { applyOverrides } from './tuning.ts';

type Timings = {
  setupMs: number;
  simulationMs: number;
  storageMs: number;
  replayMs: number;
  reportingMs: number;
};

export async function runCalibration(
  directory: string,
  config: CalibrationConfig,
  run: CalibrationRun,
  progress: (completed: number, total: number) => void,
  templates?: string,
) {
  const timing: Timings = {
    setupMs: 0,
    simulationMs: 0,
    storageMs: 0,
    replayMs: 0,
    reportingMs: 0,
  };
  let start = performance.now();
  const resumed = prepareDatabase(directory, config, run, templates);
  using db = openLeagueDatabase(directory);
  timing.setupMs = elapsed(start);
  const season = readSeason(db)!;
  const switches = runSwitches(run, config);
  const available = leagueTuningProfiles[run.profile].differentiation;
  const differentiation = {
    modifiers: switches.modifiers && available?.modifiers === true,
    quirks: switches.quirks && available?.quirks === true,
  };
  const pitchDiagnostics = config.pitchDiagnostics;
  const adjustedTuning = run.adjusted ? applyOverrides(run.profile, config.overrides) : undefined;
  const transform = adjustedTuning
    ? (frozen: FrozenGame) => ({ ...frozen, tuning: adjustedTuning })
    : undefined;
  const observeGame = (id: string, frozen: FrozenGame) => {
    const tracker = createCalibrationGameTracker(frozen, pitchDiagnostics);
    return {
      ...tracker,
      finish: () => [
        {
          sql: 'INSERT INTO calibration_game_metrics(game_id,metrics) VALUES(?,?)',
          values: [id, JSON.stringify(tracker.finish())],
        },
      ],
    };
  };
  start = performance.now();
  if (config.mode === 'screen') {
    const result = screenGames(db, config, run, differentiation, progress, transform);
    timing.storageMs = result.storageMs;
  } else {
    const total = Number(
      db.prepare("SELECT count(*) AS n FROM scheduled_games WHERE phase='regular'").get()?.n,
    );
    let completed = Number(
      db.prepare('SELECT count(*) AS n FROM calibration_game_metrics').get()?.n,
    );
    progress(completed, total);
    await fastForwardLeague(db, join(directory, 'world.sqlite'), {
      leagueId: season.leagueId,
      limit: { kind: 'through-slate', slate: regularScheduleLength(db, season.id) },
      differentiation,
      signal: new AbortController().signal,
      slatePauseMs: 0,
      tuningOverride: run.profile,
      now: () => Date.UTC(2025, 2, 27),
      acceleratedBatchSize: 96,
      observeGame,
      transformFrozenGame: transform,
      onWriteTime: (ms) => {
        timing.storageMs += ms;
      },
      onGamesCompleted: (count) => progress((completed += count), total),
    });
  }
  timing.simulationMs = Math.max(0, elapsed(start) - timing.storageMs);
  start = performance.now();
  const verification = verifyGames(db, config);
  timing.replayMs = elapsed(start);
  start = performance.now();
  const summary =
    config.mode === 'screen'
      ? summarizeCalibrationRows(db, screenRows(db), pitchDiagnostics, true)
      : summarizeCalibration(db, pitchDiagnostics, true);
  timing.reportingMs = elapsed(start);
  return {
    ...run,
    mode: config.mode,
    resumed,
    engine: season.engine,
    scorer: season.scorerVersion,
    rules: JSON.parse(season.rules) as unknown,
    differentiation: { ...differentiation, quirkRatings: switches.quirkRatings },
    referenceSeason: run.designatedHitter ? 2025 : 2019,
    timing: Object.fromEntries(
      Object.entries(timing).map(([key, value]) => [key, Math.round(value)]),
    ),
    verification,
    summary,
  };
}

function elapsed(start: number) {
  return performance.now() - start;
}

function prepareDatabase(
  directory: string,
  config: CalibrationConfig,
  run: CalibrationRun,
  templates?: string,
) {
  const file = join(directory, 'world.sqlite');
  // The caller owns the run directory. Publish only a fully initialized database.
  if (existsSync(file)) return true;
  if (templates) {
    mkdirSync(templates, { recursive: true });
    const switches = runSwitches(run, config);
    const key = [
      run.seed,
      run.designatedHitter ? 'dh' : 'non-dh',
      config.short ? 'short' : 'full',
      config.traditionalExtras ? 'traditional' : 'standard',
      switches.quirkRatings,
      !switches.quirks && !switches.quirkRatings,
    ].join('-');
    const template = join(templates, `${key}.sqlite`);
    if (!existsSync(template)) initializeDatabase(templates, template, config, run);
    const copy = join(directory, 'world-setup.sqlite');
    copyFileSync(template, copy);
    renameSync(copy, file);
    return false;
  }
  initializeDatabase(directory, file, config, run);
  return false;
}

function initializeDatabase(
  directory: string,
  file: string,
  config: CalibrationConfig,
  run: CalibrationRun,
) {
  const temporary = mkdtempSync(join(directory, 'setup-'));
  try {
    {
      using db = openLeagueDatabase(temporary);
      const switches = runSwitches(run, config);
      initializeLeague(db, {
        seed: run.seed,
        preset: config.short ? 'short' : 'full',
        quirkRatings: switches.quirkRatings,
      });
      if (!switches.quirks && !switches.quirkRatings)
        db.exec(`
        UPDATE players SET player=json_remove(player,'$.quirks','$.quirkGeneration','$.pepTalk');
        UPDATE managers SET quirks=NULL;
        UPDATE world_parks SET quirks='[]';
      `);
      const season = readSeason(db)!;
      const rules = {
        ...JSON.parse(season.rules),
        designatedHitter: run.designatedHitter,
        ...(config.traditionalExtras && { regularSeasonAutomaticRunner: false }),
      };
      db.prepare('UPDATE seasons SET rules=? WHERE id=?').run(JSON.stringify(rules), season.id);
      db.exec(`CREATE TABLE calibration_game_metrics(game_id TEXT PRIMARY KEY, metrics TEXT NOT NULL);
        CREATE TABLE calibration_screen_games(game_id TEXT PRIMARY KEY, inputs TEXT NOT NULL,
          box TEXT NOT NULL, homers TEXT NOT NULL, managerMoves TEXT NOT NULL,
          counts_stats INTEGER NOT NULL, forfeiting_side TEXT, metrics TEXT NOT NULL);`);
    }
    renameSync(join(temporary, 'world.sqlite'), file);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function screenGames(
  db: DatabaseSync,
  config: CalibrationConfig,
  run: CalibrationRun,
  differentiation: { modifiers: boolean; quirks: boolean },
  progress: (completed: number, total: number) => void,
  transform?: (frozen: FrozenGame) => FrozenGame,
) {
  const seasons = new Map(readCurrentSeasons(db).map((season) => [season.id, season]));
  const fixtures = db
    .prepare(
      `SELECT id, season_id AS seasonId, away_season_id AS awaySeasonId,
    home_team_id AS homeId, away_team_id AS awayId, scheduled_at AS scheduledAt, phase, slate
    FROM scheduled_games WHERE phase='regular' ORDER BY slate,slot,id LIMIT ?`,
    )
    .all(config.screenGames) as unknown as (Parameters<typeof freezeGame>[2] & { slate: number })[];
  if (fixtures.length !== config.screenGames)
    throw new Error(`Only ${fixtures.length} regular-season fixtures are available for screening.`);
  const exists = db.prepare('SELECT 1 FROM calibration_screen_games WHERE game_id=?');
  const insert = db.prepare(`INSERT INTO calibration_screen_games
    (game_id,inputs,box,homers,managerMoves,counts_stats,forfeiting_side,metrics) VALUES(?,?,?,?,?,?,?,?)`);
  let completed = fixtures.filter(({ id }) => exists.get(id)).length;
  let storageMs = 0;
  progress(completed, fixtures.length);
  for (const fixture of fixtures) {
    if (exists.get(fixture.id)) continue;
    // Freeze opening cards with the baseline profile so pitch comparisons use the same players.
    const opening = freezeGame(
      db,
      seasons,
      fixture,
      fixture.slate,
      config.profiles[0],
      differentiation,
      Date.UTC(2025, 2, 27),
    );
    const tuning = leagueTuningProfiles[run.profile];
    const park = frozenParkContext(db, opening.fixture.parkContext?.id, tuning.parkLayout === 1);
    const inputs = {
      ...opening,
      fixture: { ...opening.fixture, ...(park && { parkContext: park }) },
      tuningProfile: run.profile,
      tuning,
    };
    const frozen = transform ? transform(inputs) : inputs;
    const tracker = createCalibrationGameTracker(frozen, config.pitchDiagnostics);
    const playback = createPlayback(frozen, { onPitchDecision: tracker.onPitchDecision });
    while (playback.snapshot().status === 'playing') {
      const before = playback.snapshot().position;
      const event = playback.advance();
      if (event) tracker.record(event, before);
    }
    const final = playback.snapshot();
    if (final.status !== 'final') throw new Error('The screen game did not finish.');
    const result = final.result;
    const homers: Record<string, number> = {};
    for (const play of result.plays)
      if (play.outcome === 'homeRun') homers[play.batterId] = (homers[play.batterId] ?? 0) + 1;
    const moves = {
      away: managerMoveCredits(result, 'away', frozen.fixture.away),
      home: managerMoveCredits(result, 'home', frozen.fixture.home),
    };
    const start = performance.now();
    inTransaction(db, () =>
      insert.run(
        fixture.id,
        JSON.stringify(frozen),
        JSON.stringify(result),
        JSON.stringify(homers),
        JSON.stringify(moves),
        Number(result.forfeit?.countsStats ?? true),
        result.forfeit?.losingSide ?? null,
        JSON.stringify(tracker.finish()),
      ),
    );
    storageMs += elapsed(start);
    progress(++completed, fixtures.length);
  }
  return { storageMs };
}

function screenRows(db: DatabaseSync) {
  return db
    .prepare(
      `SELECT inputs,box,homers,managerMoves,counts_stats,forfeiting_side,metrics
    FROM calibration_screen_games ORDER BY game_id`,
    )
    .iterate() as Iterable<CalibrationRow>;
}

function verifyGames(db: DatabaseSync, config: CalibrationConfig) {
  const query =
    config.mode === 'screen'
      ? 'SELECT game_id AS id,inputs,metrics,box,homers FROM calibration_screen_games'
      : `SELECT r.game_id AS id,r.inputs,m.metrics,g.box_score AS box,g.home_runs_by_batter AS homers
       FROM league_game_runs r JOIN calibration_game_metrics m ON m.game_id=r.game_id
       JOIN league_game_results g ON g.game_id=r.game_id`;
  type Row = { id: string; inputs: string; metrics: string; box: string; homers: string };
  const ordered = `SELECT * FROM (${query}) ORDER BY id`;
  // Stream full verification and load only two games for the default sample.
  const first = config.verify
    ? undefined
    : (db.prepare(`${ordered} LIMIT 1`).get() as Row | undefined);
  const last = config.verify
    ? undefined
    : (db.prepare(`${ordered} DESC LIMIT 1`).get() as Row | undefined);
  const selected = config.verify
    ? (db.prepare(ordered).iterate() as Iterable<Row>)
    : [first, ...(last?.id !== first?.id ? [last] : [])].filter((row): row is Row => Boolean(row));
  let checked = 0;
  for (const row of selected) {
    const replayed = replayCalibrationGame(
      JSON.parse(row.inputs) as FrozenGame,
      config.pitchDiagnostics,
      row,
    );
    if (JSON.stringify(replayed) !== row.metrics)
      throw new Error(`Calibration replay differs for ${row.id}.`);
    checked++;
  }
  return { mode: config.verify ? 'full' : 'sample', checked };
}
