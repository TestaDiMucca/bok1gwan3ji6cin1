import type { DatabaseSync } from 'node:sqlite';
import { readLeagueReroll } from '#server/application/management/leagues/reroll/state';
import { CheckpointMismatchError } from '#errors/custom-errors';
import { confirmedCatchUpCutoff } from '#server/baseball/league/catch-up';
import { setTimeout as sleep } from 'node:timers/promises';
import type { LeaguePlaybackPacing } from '#models/admin';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { readClock } from '#server/baseball/league/clock-repository';
import { nextPostseasonWrites } from '#server/baseball/league/scheduling/postseason-scheduling';
import {
  regularScheduleLength,
  scheduleLength,
} from '#server/baseball/league/scheduling/schedule-repository';
import { readCurrentSeasons, type StoredSeason } from '#server/baseball/league/repository';
import { playCalendarSlate, type SlateRuntime } from './slate-playback.ts';

export interface LeaguePacing {
  readonly pitchMs: number;
  readonly slatePauseMs: number;
  readonly leaguePacing?: (id: string) => LeaguePlaybackPacing;
  readonly now?: () => number;
  readonly bootTime?: number;
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly restStart?: string | null;
  readonly restEnd?: string | null;
}

export type SimulationLimit =
  | { readonly kind: 'through-slate'; readonly slate: number }
  | { readonly kind: 'through-progress'; readonly slate: number }
  | { readonly kind: 'single-round'; readonly slate: number }
  | { readonly kind: 'complete-season' }
  | { readonly kind: 'through-now'; readonly instant: number };

interface FastForwardOptions {
  readonly writer?: ReturnType<typeof createWriteQueue>;
  readonly leagueId: string;
  readonly limit: SimulationLimit;
  readonly signal: AbortSignal;
  readonly slatePauseMs: number;
  readonly leaguePacing?: LeaguePacing['leaguePacing'];
  readonly now?: () => number;
  readonly tuningOverride?: SlateRuntime['tuningOverride'];
  readonly differentiation?: SlateRuntime['differentiation'];
  readonly acceleratedBatchSize?: number;
  readonly observeGame?: SlateRuntime['observeGame'];
  readonly transformFrozenGame?: SlateRuntime['transformFrozenGame'];
  readonly onGamesCompleted?: SlateRuntime['onGamesCompleted'];
  readonly onWriteTime?: (milliseconds: number) => void;
  readonly maxSlate?: number;
  readonly postseasonThroughSlates?: Readonly<Record<string, number>>;
  readonly frontiers?: Readonly<Record<string, { slate: number; slots: readonly number[] }>>;
}

export function startSlateRunner(
  database: DatabaseSync,
  filename: string,
  pacing: LeaguePacing,
  onError: (error: unknown) => void,
  sharedWriter?: ReturnType<typeof createWriteQueue>,
  onInfo: (fields: Record<string, unknown>, message: string) => void = () => {},
  onCheckpointMismatch?: (error: CheckpointMismatchError) => void,
  runCatchUp?: (season: StoredSeason, cutoff: number, signal: AbortSignal) => Promise<void>,
) {
  const abort = new AbortController();
  const writer = sharedWriter ?? createWriteQueue(filename);
  const failedLeagues = new Set<string>();
  const claimed = new Set<string>();
  const tasks = new Map<string, { controller: AbortController; done: Promise<void> }>();
  const now = pacing.now ?? Date.now;
  const runtime: SlateRuntime = {
    database,
    writer,
    signal: abort.signal,
    now,
    bootTime: pacing.bootTime ?? now(),
    pitchMs: pacing.pitchMs,
    leaguePacing: pacing.leaguePacing,
    restStart: pacing.restStart,
    restEnd: pacing.restEnd,
    wait: (ms) =>
      pacing.wait ? pacing.wait(ms, abort.signal) : sleep(ms, undefined, { signal: abort.signal }),
  };
  const discovery = discover().catch((error: unknown) => {
    if (!abort.signal.aborted) onError(error);
  });

  async function discover() {
    while (!abort.signal.aborted) {
      const seasons = readCurrentSeasons(database).filter(
        ({ schedulePublished, playbackPaused }) => schedulePublished && !playbackPaused,
      );
      const byId = new Map(seasons.map((season) => [season.id, season]));
      for (const first of seasons) {
        if (claimed.has(first.id) || readLeagueReroll(database, first.leagueId)) continue;
        const group = regularGroup(first, byId);
        if (!group || group.some((season) => readLeagueReroll(database, season.leagueId))) continue;
        for (const season of group) claimed.add(season.id);
        const controller = new AbortController();
        const signal = AbortSignal.any([abort.signal, controller.signal]);
        const groupRuntime: SlateRuntime = {
          ...runtime,
          signal,
          wait: (ms) => (pacing.wait ? pacing.wait(ms, signal) : sleep(ms, undefined, { signal })),
        };
        const done = guard(group, signal, () => runGroup(groupRuntime, group)).then(() => {
          for (const season of group) tasks.delete(season.id);
          if (controller.signal.aborted) group.forEach(({ id }) => claimed.delete(id));
        });
        for (const season of group) tasks.set(season.id, { controller, done });
      }
      await runtime.wait(250);
    }
  }

  async function guard(
    seasons: readonly StoredSeason[],
    signal: AbortSignal,
    run: () => Promise<void>,
  ) {
    try {
      await run();
    } catch (error) {
      if (signal.aborted && error instanceof Error && error.name === 'AbortError') return;
      if (error instanceof CheckpointMismatchError && onCheckpointMismatch) {
        onInfo(
          { event: 'checkpoint-recovery', gameId: error.gameId },
          'Resetting and replaying seasons after a checkpoint mismatch.',
        );
        onCheckpointMismatch(error);
        return;
      }
      for (const season of seasons) failedLeagues.add(season.leagueId);
      onError(
        new Error(`Season runner failed for ${seasons.map(({ id }) => id).join(', ')}.`, {
          cause: error,
        }),
      );
    }
  }

  async function runGroup(runtime: SlateRuntime, seasons: readonly StoredSeason[]) {
    const leagueIds = seasons.map(({ leagueId }) => leagueId);
    onInfo(
      {
        job: 'league-simulation',
        event: 'started',
        leagueIds,
        seasonIds: seasons.map(({ id }) => id),
      },
      'League simulation started.',
    );
    await prepareClocks(runtime, seasons);
    const cutoff = confirmedCatchUpCutoff(database, seasons);
    if (cutoff !== undefined) {
      if (runCatchUp) {
        await runCatchUp(seasons[0], cutoff, runtime.signal);
      } else {
        const accelerated = { ...runtime, pitchMs: 0, fastForward: { throughTime: cutoff } };
        if (await runRegularSeason(accelerated, seasons, 0))
          for (const season of seasons) await runPostseason(accelerated, season, 0);
        if (runtime.signal.aborted) return;
        await runtime.writer.write([
          { publication: { kind: 'finish-catch-up', seasonIds: seasons.map((s) => s.id) } },
        ]);
      }
      if (runtime.signal.aborted) return;
    }
    const completed = await runRegularSeason(runtime, seasons, pacing.slatePauseMs);
    if (completed) {
      await Promise.all(
        seasons.map((season) =>
          guard([season], runtime.signal, () =>
            runPostseason(runtime, season, pacing.slatePauseMs),
          ),
        ),
      );
    }
    if (!runtime.signal.aborted)
      onInfo(
        {
          job: 'league-simulation',
          event: completed ? 'completed' : 'stopped',
          leagueIds,
          seasonIds: seasons.map(({ id }) => id),
        },
        completed ? 'League simulation completed.' : 'League simulation stopped.',
      );
  }

  return {
    failed: (leagueId: string) => failedLeagues.has(leagueId),
    async pause(seasonId: string) {
      const task = tasks.get(seasonId);
      task?.controller.abort();
      await task?.done;
    },
    async close() {
      const activeSeasonIds = [...tasks.keys()];
      abort.abort();
      await discovery;
      await Promise.all([...new Set(tasks.values())].map(({ done }) => done));
      if (activeSeasonIds.length > 0)
        onInfo(
          { job: 'league-simulation', event: 'stopped', activeSeasons: activeSeasonIds },
          'League simulations stopped.',
        );
      if (!sharedWriter) await writer.close();
    },
  };
}

export async function fastForwardLeague(
  database: DatabaseSync,
  filename: string,
  options: FastForwardOptions,
): Promise<number> {
  const { leagueId, limit, signal, slatePauseMs } = options;
  const seasons = readCurrentSeasons(database).filter(({ schedulePublished }) => schedulePublished);
  const selected = seasons.find((season) => season.leagueId === leagueId);
  if (!selected) throw new Error(`No published season for ${leagueId}. Run setup:league first.`);
  const group = regularGroup(selected, new Map(seasons.map((season) => [season.id, season])));
  if (!group) throw new Error(`${selected.leagueName} is missing its paired season.`);
  validateSimulationLimit(database, selected, limit);
  const seasonIds = group.map(({ id }) => id);
  const placeholders = seasonIds.map(() => '?').join(',');
  const finals = database.prepare(`
    SELECT count(*) AS count FROM league_game_results r
    JOIN scheduled_games g ON g.id=r.game_id
    WHERE g.season_id IN (${placeholders}) OR g.away_season_id IN (${placeholders})
  `);
  const countFinals = () => Number(finals.get(...seasonIds, ...seasonIds)?.count);
  const start = countFinals();
  const queue = options.writer ?? createWriteQueue(filename);
  const writer = options.onWriteTime
    ? {
        ...queue,
        write: async (operations: Parameters<typeof queue.write>[0]) => {
          const start = performance.now();
          try {
            await queue.write(operations);
          } finally {
            options.onWriteTime?.(performance.now() - start);
          }
        },
      }
    : queue;
  const now = options.now ?? Date.now;
  const runtime: SlateRuntime = {
    database,
    writer,
    signal,
    now,
    bootTime: now(),
    pitchMs: 0,
    tuningOverride: options.tuningOverride,
    differentiation: options.differentiation,
    acceleratedBatchSize: options.acceleratedBatchSize,
    observeGame: options.observeGame,
    transformFrozenGame: options.transformFrozenGame,
    onGamesCompleted: options.onGamesCompleted,
    leaguePacing: options.leaguePacing,
    fastForward: {
      throughTime: limit.kind === 'through-now' ? limit.instant : undefined,
      frontiers: options.frontiers,
    },
    wait: (ms) => sleep(ms, undefined, { signal }),
  };
  try {
    await prepareClocks(runtime, group);
    const cutoff = 'slate' in limit ? limit.slate : options.maxSlate;
    const regularComplete = await runRegularSeason(runtime, group, slatePauseMs, cutoff);
    if (regularComplete && limit.kind !== 'through-slate')
      await Promise.all(
        group.map((season) =>
          runPostseason(
            runtime,
            season,
            slatePauseMs,
            options.postseasonThroughSlates?.[season.id] ?? cutoff,
          ),
        ),
      );
  } catch (error) {
    if (!signal.aborted || !(error instanceof Error) || error.name !== 'AbortError') throw error;
  } finally {
    if (!options.writer) await queue.close();
  }
  return countFinals() - start;
}

function regularGroup(
  first: StoredSeason,
  byId: ReadonlyMap<string, StoredSeason>,
): StoredSeason[] | undefined {
  if (!first.partnerSeasonId) return [first];
  const second = byId.get(first.partnerSeasonId);
  return second?.partnerSeasonId === first.id ? [first, second] : undefined;
}

function validateSimulationLimit(
  database: DatabaseSync,
  season: StoredSeason,
  limit: SimulationLimit,
): void {
  if (limit.kind === 'through-now') {
    if (season.mode === 'constant')
      throw new Error('--through-now is available for real-time and monthly leagues.');
    return;
  }
  if (season.mode !== 'constant')
    throw new Error('Use --through-now for a real-time or monthly league.');
  if (
    limit.kind === 'single-round' &&
    limit.slate !== (readClock(database, season.id)?.slate ?? 1)
  ) {
    throw new Error('The selected round is no longer current.');
  }
  if (limit.kind === 'through-slate') {
    const length = regularScheduleLength(database, season.id);
    if (!Number.isSafeInteger(limit.slate) || limit.slate < 1 || limit.slate > length) {
      throw new Error(`Choose a regular-season slate between 1 and ${length}.`);
    }
  } else if (
    limit.kind === 'through-progress' &&
    (!Number.isSafeInteger(limit.slate) || limit.slate < 1)
  ) {
    throw new Error('The saved season progress is invalid.');
  }
}

async function prepareClocks(runtime: SlateRuntime, seasons: readonly StoredSeason[]) {
  await runtime.writer.write([
    ...seasons.map(({ id }) => ({
      sql: 'INSERT INTO league_clock (season_id, slate, resume_at) VALUES (?, 1, 0) ON CONFLICT(season_id) DO NOTHING',
      values: [id],
    })),
    { pruneHistory: true },
  ]);
}

async function runRegularSeason(
  runtime: SlateRuntime,
  seasons: readonly StoredSeason[],
  pauseMs: number,
  throughSlate = Infinity,
): Promise<boolean> {
  const { database, signal } = runtime;
  const length = regularScheduleLength(database, seasons[0].id);
  if (!length || seasons.some(({ id }) => regularScheduleLength(database, id) !== length)) {
    throw new Error('A scheduled season group has an incomplete or incompatible regular calendar.');
  }
  while (!signal.aborted) {
    const clocks = seasons.map(({ id }) => requireClock(database, id));
    if (clocks.every(({ slate }) => slate > length)) return true;
    const slate = clocks[0].slate;
    if (clocks.some((clock) => clock.slate !== slate))
      throw new Error('The paired regular-season clocks disagree.');
    if (slate > throughSlate) return false;
    await waitForSlate(runtime, Math.max(...clocks.map(({ resumeAt }) => resumeAt)));
    if (!(await playCalendarSlate(runtime, seasons, slate)) || signal.aborted) return false;
    await advanceClocks(runtime, seasons, slate, pauseMs);
  }
  return false;
}

async function runPostseason(
  runtime: SlateRuntime,
  season: StoredSeason,
  pauseMs: number,
  throughSlate = Infinity,
) {
  const { database, signal } = runtime;
  while (!signal.aborted) {
    const { slate, resumeAt } = requireClock(database, season.id);
    if (slate > throughSlate) return;
    if (slate > scheduleLength(database, season.id)) {
      await runtime.writer.write(nextPostseasonWrites(database, season, slate, runtime.now()));
      if (slate > scheduleLength(database, season.id)) return;
    }
    await waitForSlate(runtime, resumeAt);
    if (!(await playCalendarSlate(runtime, [season], slate)) || signal.aborted) return;
    await advanceClocks(runtime, [season], slate, pauseMs);
  }
}

function requireClock(database: DatabaseSync, seasonId: string) {
  const clock = readClock(database, seasonId);
  if (!clock) throw new Error(`No clock for season ${seasonId}.`);
  return clock;
}

async function waitForSlate(runtime: SlateRuntime, resumeAt: number) {
  if (runtime.fastForward) return;
  while (resumeAt > runtime.now() && !runtime.signal.aborted) {
    await runtime.wait(Math.min(500, resumeAt - runtime.now()));
  }
}

async function advanceClocks(
  runtime: SlateRuntime,
  seasons: readonly StoredSeason[],
  slate: number,
  pauseMs: number,
) {
  const ids = seasons.map(({ id }) => id);
  const record = runtime.database
    .prepare(
      `
    SELECT max(r.completed_at) AS finishedAt FROM scheduled_games g JOIN league_game_results r ON r.game_id = g.id
    WHERE g.slate = ? AND g.season_id IN (${ids.map(() => '?').join(', ')})
  `,
    )
    .get(slate, ...ids);
  if (typeof record?.finishedAt !== 'number')
    throw new Error(`Slate ${slate} has no final results.`);
  const finishedAt = record.finishedAt;
  await runtime.writer.write(
    seasons.map((season) => ({
      sql: 'UPDATE league_clock SET slate = ?, resume_at = ? WHERE season_id = ? AND slate = ?',
      values: [
        slate + 1,
        season.mode === 'constant'
          ? finishedAt + (runtime.leaguePacing?.(season.leagueId).roundPauseMs ?? pauseMs)
          : 0,
        season.id,
        slate,
      ],
      expectChanges: 1,
    })),
  );
}
