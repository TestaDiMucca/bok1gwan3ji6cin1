import { strategyPreparationWrites } from '#server/baseball/league/managers/strategy/commits';
import { freezeGame } from '#server/baseball/league/analysis/freeze-game';
import type { LeagueTuningId } from '#data/simulation/league-tuning';
import type { DifferentiationSwitches } from '#models/differentiation';
import { readPlaybackSettings } from '#server/application/management/playback-settings';
import type { DatabaseSync } from 'node:sqlite';
import { CheckpointMismatchError } from '#errors/custom-errors';
import type { EffectiveLeaguePlayback } from '#models/admin';
import type { GamePhase } from '#models/league/league';
import { pitchDelay } from '#server/baseball/simulation/games/pacing';
import type { createWriteQueue, WriteOperation } from '#server/infrastructure/storage/write-queue';
import { isSimulationEngine } from '#simulation/game';
import {
  checkpointWrites,
  matchesLiveCheckpoint,
  readStoredGame,
  resultWrite,
  scoutingWrite,
  startGameWrite,
} from '#server/baseball/league/history/game-checkpoints';
import { notableGameWrites } from '#server/baseball/league/history/notable-writes';
import { createLeaguePlayback } from './league-playback.ts';
import { type StoredSeason } from '#server/baseball/league/repository';
import { restingUntil } from '#server/baseball/league/rest-hours';
import type { GameEvent, GamePosition } from '#models/game-result';
import type { GameOptions } from '#simulation/game-v3';
import type { FrozenGame } from '#server/baseball/simulation/games/playback';
import { setImmediate as yieldLoop } from 'node:timers/promises';

export interface GameObserver {
  readonly onPitchDecision?: GameOptions['onPitchDecision'];
  record: (event: GameEvent, before: GamePosition) => void;
  finish: () => WriteOperation[];
}

interface FixtureRow {
  id: string;
  slot: number;
  seasonId: string;
  awaySeasonId: string | null;
  homeId: string;
  awayId: string;
  scheduledAt: number | null;
  phase: GamePhase;
  cursor: number | null;
  status: 'live' | 'final' | null;
}

interface CurrentGame {
  id: string;
  playback: ReturnType<typeof createLeaguePlayback>;
  cursor: number;
  nextPitch: number;
  pitchMs: number;
  stage?: string;
  wrapupMs: number;
  closed?: boolean;
  observer?: GameObserver;
}

const minimumStartGapMs = 60_000;
const maximumStartGapMs = 5 * 60_000;
// Let API requests run after this much continuous game preparation work.
const preparationSliceMs = 16;

export interface SlateRuntime {
  database: DatabaseSync;
  writer: ReturnType<typeof createWriteQueue>;
  now: () => number;
  wait: (ms: number) => Promise<void>;
  signal: AbortSignal;
  pitchMs: number;
  leaguePacing?: (id: string) => EffectiveLeaguePlayback;
  tuningOverride?: LeagueTuningId;
  differentiation?: DifferentiationSwitches;
  acceleratedBatchSize?: number;
  observeGame?: (id: string, frozen: FrozenGame) => GameObserver;
  transformFrozenGame?: (frozen: FrozenGame) => FrozenGame;
  onGamesCompleted?: (count: number) => void;
  bootTime: number;
  fastForward?: {
    readonly throughTime?: number;
    readonly frontiers?: Readonly<Record<string, { slate: number; slots: readonly number[] }>>;
  };
  restStart?: string | null;
  restEnd?: string | null;
}

export async function playCalendarSlate(
  runtime: SlateRuntime,
  seasons: readonly StoredSeason[],
  slate: number,
): Promise<boolean> {
  const { database, now, wait, writer, signal, fastForward } = runtime;
  const bySeason = new Map(seasons.map((season) => [season.id, season]));
  const ids = [...bySeason.keys()];
  const publishedFixtures = database
    .prepare(
      `
    SELECT g.id, g.slot, g.season_id AS seasonId, g.away_season_id AS awaySeasonId, g.home_team_id AS homeId, g.away_team_id AS awayId,
           g.scheduled_at AS scheduledAt, g.phase, r.cursor, r.status
    FROM scheduled_games g LEFT JOIN league_game_runs r ON r.game_id = g.id
    WHERE g.slate = ? AND g.season_id IN (${ids.map(() => '?').join(', ')})
    ORDER BY g.season_id, g.slot
  `,
    )
    .all(slate, ...ids) as unknown as FixtureRow[];
  if (!publishedFixtures.length) throw new Error(`No games were published for slate ${slate}.`);
  const fixtures = publishedFixtures.filter(({ seasonId, slot }) => {
    const frontier = fastForward?.frontiers?.[seasonId];
    return !frontier || frontier.slate !== slate || frontier.slots.includes(slot);
  });
  const limited = fixtures.length < publishedFixtures.length;

  const incomplete = fixtures.filter(({ status }) => status !== 'final');
  const startDelays = constantPlayStartDelays(fixtures, bySeason, runtime);
  const restWindows = new Map(
    seasons.map((season) => {
      const pacing = runtime.leaguePacing?.(season.leagueId);
      return [
        season.id,
        {
          start: pacing?.restStart === undefined ? runtime.restStart : pacing.restStart,
          end: pacing?.restEnd === undefined ? runtime.restEnd : pacing.restEnd,
        },
      ] as const;
    }),
  );
  const cutoff = fastForward?.throughTime;
  let pending =
    cutoff === undefined
      ? incomplete
      : incomplete.filter(({ scheduledAt }) => scheduledAt !== null && scheduledAt <= cutoff);
  const deferred = pending.length < incomplete.length;
  let active: CurrentGame[] = [];
  while (!signal.aborted && (pending.length || active.length)) {
    const time = now();
    const restEnds = new Map(
      seasons.map((season) => {
        const { start, end } = restWindows.get(season.id)!;
        return [
          season.id,
          fastForward || season.mode !== 'constant'
            ? undefined
            : restingUntil(time, start ?? null, end ?? null),
        ] as const;
      }),
    );
    const due = fastForward
      ? pending
      : pending.filter(
          (game) =>
            dueAt(game) <= time &&
            !(
              restEnds.get(game.seasonId) !== undefined &&
              game.status === null &&
              bySeason.get(game.seasonId)?.mode === 'constant'
            ),
        );
    const dueIds = new Set(due.map(({ id }) => id));
    pending = pending.filter((game) => !dueIds.has(game.id));
    active.push(...(await openGames(runtime, bySeason, due, slate, time, startDelays)));

    const writes: WriteOperation[] = [];
    let sliceStart = performance.now();
    for (const game of active) {
      const changes = advanceDueGame(game, now(), runtime.acceleratedBatchSize);
      if (changes.length) changes.push(resumeTimeWrite(game));
      writes.push(...changes);
      if (performance.now() - sliceStart >= preparationSliceMs) {
        await yieldLoop();
        sliceStart = performance.now();
      }
    }
    const remaining = active.filter((game) => !game.closed);
    if (remaining.length !== active.length) writes.push({ pruneHistory: true });
    await writer.write(writes);
    const completed = active.length - remaining.length;
    if (completed) runtime.onGamesCompleted?.(completed);
    active = remaining;

    if (pending.length || active.length) {
      const next = Math.min(
        ...pending.map((game) =>
          restEnds.get(game.seasonId) !== undefined &&
          game.status === null &&
          bySeason.get(game.seasonId)?.mode === 'constant'
            ? Math.max(dueAt(game), restEnds.get(game.seasonId)!)
            : dueAt(game),
        ),
        ...active.map(({ nextPitch }) => nextPitch),
      );
      const delay = Math.max(0, next - now());
      await wait(active.length ? Math.min(500, delay) : delay);
    }
  }
  return !signal.aborted && !deferred && !limited;
}

function constantPlayStartDelays(
  fixtures: readonly FixtureRow[],
  seasons: ReadonlyMap<string, StoredSeason>,
  runtime: SlateRuntime,
): ReadonlyMap<string, number> {
  if (runtime.fastForward || runtime.pitchMs === 0) return new Map();
  const delays = new Map<string, number>();
  let delay = 0;
  let count = 0;
  for (const fixture of fixtures) {
    if (fixture.status !== null || seasons.get(fixture.seasonId)?.mode !== 'constant') continue;
    if (count > 0) delay += nextStartGapMs();
    delays.set(fixture.id, delay);
    count++;
  }
  return delays;
}

function nextStartGapMs(): number {
  return (
    Math.floor(Math.random() * (maximumStartGapMs - minimumStartGapMs + 1)) + minimumStartGapMs
  );
}

function dueAt(game: FixtureRow): number {
  return game.status === 'live' ? 0 : (game.scheduledAt ?? 0);
}

async function openGames(
  runtime: SlateRuntime,
  seasons: ReadonlyMap<string, StoredSeason>,
  fixtures: readonly FixtureRow[],
  slate: number,
  now: number,
  startDelays: ReadonlyMap<string, number>,
): Promise<CurrentGame[]> {
  checkRestoreCancellation(runtime.signal);
  if (!fixtures.length) return [];
  const { database, writer, pitchMs } = runtime;
  // Close due years on the writer before freezing new games. Each request is bounded.
  if (fixtures.some(({ id }) => !readStoredGame(database, id)))
    while (await writer.writeResult([{ parkMaintenance: { now } }])) {
      checkRestoreCancellation(runtime.signal);
    }
  await prepareGameStaff(runtime, fixtures, seasons, slate, now);
  checkRestoreCancellation(runtime.signal);
  const pitchBySeason = new Map(
    [...seasons].map(([id, { leagueId }]) => [
      id,
      runtime.leaguePacing?.(leagueId).leaguePitchMs ?? pitchMs,
    ]),
  );
  const decisionWrites = fixtures
    .filter(({ status }) => status === null)
    .map(({ id }) => ({ farmDecision: { sourceGameId: id, now, phase: 'prepare' as const } }));
  if (decisionWrites.length) await writer.write(decisionWrites);
  checkRestoreCancellation(runtime.signal);
  const prepared = [];
  let sliceStart = performance.now();
  for (const fixture of fixtures) {
    checkRestoreCancellation(runtime.signal);
    const stored = readStoredGame(database, fixture.id);
    const inputs = stored
      ? (JSON.parse(stored.inputs) as FrozenGame)
      : freezeGame(
          database,
          seasons,
          fixture,
          slate,
          runtime.tuningOverride,
          runtime.differentiation,
          now,
        );
    const frozen = !stored ? (runtime.transformFrozenGame?.(inputs) ?? inputs) : inputs;
    if (!isSimulationEngine(frozen.engine))
      throw new Error(`Unsupported engine version for ${fixture.id}.`);
    const observer = runtime.observeGame?.(fixture.id, frozen);
    const playback = createLeaguePlayback(frozen, observer);
    await restoreCursor(playback, stored?.cursor ?? 0, runtime.signal);
    verifyRestoredPlayback(playback, stored, fixture.id);
    const { accelerated, stage, deadline, wrapupMs } = phaseTiming(
      { ...runtime, pitchMs: pitchBySeason.get(fixture.seasonId) ?? pitchMs },
      fixture,
      stored,
      now,
      startDelays.get(fixture.id) ?? 0,
    );
    prepared.push({
      frozen,
      stored,
      game: {
        id: fixture.id,
        playback,
        cursor: stored?.cursor ?? 0,
        nextPitch: deadline,
        stage,
        observer,
        wrapupMs,
        pitchMs: gamePitchMs(accelerated, runtime, pitchBySeason.get(fixture.seasonId) ?? pitchMs),
      },
    });
    if (performance.now() - sliceStart >= preparationSliceMs) {
      await yieldLoop();
      sliceStart = performance.now();
    }
  }
  checkRestoreCancellation(runtime.signal);
  return saveOpenedGames(runtime, seasons, prepared, slate, now);
}

function coachSeasonIds(fixtures: readonly FixtureRow[]) {
  return [...new Set(fixtures.flatMap((f) => [f.seasonId, f.awaySeasonId ?? f.seasonId]))].sort();
}

async function prepareGameStaff(
  { writer }: SlateRuntime,
  fixtures: readonly FixtureRow[],
  seasons: ReadonlyMap<string, StoredSeason>,
  slate: number,
  now: number,
) {
  if (!fixtures.some((fixture) => fixture.cursor == null)) return;
  await writer.write([{ seasonCoachStart: { seasonIds: coachSeasonIds(fixtures), now } }]);
  if (slate === 1)
    await writer.write([{ seasonManagerStart: { seasonIds: [...seasons.keys()], now } }]);
  const clubs = new Map<string, { seasonId: string; teamId: string }>();
  for (const game of fixtures) {
    if (game.cursor != null) continue;
    for (const club of [
      { seasonId: game.awaySeasonId ?? game.seasonId, teamId: game.awayId },
      { seasonId: game.seasonId, teamId: game.homeId },
    ])
      clubs.set(JSON.stringify(club), club);
  }
  if (clubs.size) await writer.write([{ disciplinePrepare: [...clubs.values()] }]);
}

function gamePitchMs(accelerated: boolean, runtime: SlateRuntime, pitchMs: number) {
  return accelerated || runtime.fastForward ? 0 : pitchMs;
}

async function saveOpenedGames(
  runtime: SlateRuntime,
  seasons: ReadonlyMap<string, StoredSeason>,
  prepared: { frozen: FrozenGame; stored: ReturnType<typeof readStoredGame>; game: CurrentGame }[],
  slate: number,
  now: number,
): Promise<CurrentGame[]> {
  const { writer } = runtime;
  const newGames = prepared
    .filter(({ stored }) => !stored)
    .flatMap(({ game, frozen }) => {
      const snapshot = game.playback.snapshot();
      const insert = startGameWrite(game.id, frozen, snapshot);
      return snapshot.status === 'final' && !game.stage
        ? [
            ...strategyPreparationWrites(frozen),
            insert,
            { openingNews: { gameId: game.id, now } },
            resultWrite(game.id, snapshot.result, now, undefined, snapshot),
            scoutingWrite(game.id),
            { readinessGameId: game.id },
            {
              statsGameId: game.id,
              situational: game.playback.situationalStats(),
              visual: game.playback.visualStats(),
              notables: game.playback.notablePlays()!,
            },
            ...notableGameWrites(game.id, game.playback.notablePlays()!),
            ...game.playback.reviewWrites(game.id),
            ...(game.observer?.finish() ?? []),
            { farmDecision: { sourceGameId: game.id, now } },
          ]
        : [...strategyPreparationWrites(frozen), insert];
    });
  const starts: WriteOperation[] =
    slate === 1 && newGames.length > 0
      ? [...seasons.values()]
          .filter(({ mode, startedAt }) => mode === 'constant' && startedAt == null)
          .map(({ id }) => ({
            sql: 'UPDATE seasons SET started_at=? WHERE id=? AND started_at IS NULL',
            values: [now, id],
          }))
      : [];
  const live = prepared.filter(
    ({ game }) => game.playback.snapshot().status === 'playing' || game.stage,
  );
  const stages = prepared
    .filter(({ stored }) => !stored)
    .flatMap(({ game }) =>
      game.stage
        ? [
            {
              sql: "UPDATE league_game_runs SET stage=?,stage_until=?,status='live' WHERE game_id=?",
              values: [game.stage, game.nextPitch, game.id],
            },
          ]
        : [],
    );
  await writer.write([
    ...newGames,
    ...stages,
    ...prepared.map(({ game }) => resumeTimeWrite(game)),
    ...starts,
    ...(live.length < prepared.length ? [{ pruneHistory: true as const }] : []),
  ]);
  const immediate = prepared.length - live.length;
  if (immediate) runtime.onGamesCompleted?.(immediate);
  return live.map(({ game }) => game);
}

function checkRestoreCancellation(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Game restore cancelled.', 'AbortError');
}

export async function restoreCursor(
  playback: ReturnType<typeof createLeaguePlayback>,
  count: number,
  signal: AbortSignal,
) {
  checkRestoreCancellation(signal);
  let sliceStart = performance.now();
  for (let cursor = 0; cursor < count; cursor++) {
    playback.advance();
    if (cursor % 64 === 0 && performance.now() - sliceStart >= preparationSliceMs) {
      await yieldLoop();
      checkRestoreCancellation(signal);
      sliceStart = performance.now();
    }
  }
}

function advanceDueGame(
  game: CurrentGame,
  now: number,
  acceleratedBatchSize = 24,
): WriteOperation[] {
  if (game.nextPitch > now) return [];
  if (game.stage === 'wrapping') {
    game.closed = true;
    const snapshot = game.playback.snapshot();
    return [
      ...checkpointWrites(
        game.id,
        game.cursor,
        [],
        snapshot,
        now,
        game.playback.pitchingDecisions(),
        game.playback.notablePlays(),
        false,
        game.playback.situationalStats(),
        game.playback.visualStats(),
      ),
      ...game.playback.reviewWrites(game.id),
      ...(game.observer?.finish() ?? []),
      { farmDecision: { sourceGameId: game.id, now } },
      {
        sql: 'UPDATE league_game_runs SET stage=NULL,stage_until=NULL WHERE game_id=?',
        values: [game.id],
      },
    ];
  }
  const stageWrites: WriteOperation[] =
    game.stage === 'warming'
      ? [
          {
            sql: 'UPDATE league_game_runs SET stage=NULL,stage_until=NULL WHERE game_id=?',
            values: [game.id],
          },
        ]
      : [];
  game.stage = undefined;
  const before = game.cursor;
  const events = [];
  const count = game.pitchMs === 0 ? acceleratedBatchSize : 1;
  for (let index = 0; index < count && game.playback.snapshot().status === 'playing'; index++) {
    const event = game.playback.advance();
    if (event) events.push(event);
  }
  const snapshot = game.playback.snapshot();
  game.cursor += events.length;
  game.nextPitch = now + pitchDelay(game.pitchMs, snapshot);
  if (snapshot.status === 'final' && game.wrapupMs > 0) {
    game.stage = 'wrapping';
    game.nextPitch = now + game.wrapupMs;
    return [
      ...stageWrites,
      ...checkpointWrites(
        game.id,
        before,
        events,
        snapshot,
        now,
        game.playback.pitchingDecisions(),
        game.playback.notablePlays(),
        true,
      ),
      {
        sql: "UPDATE league_game_runs SET stage='wrapping',stage_until=? WHERE game_id=?",
        values: [game.nextPitch, game.id],
      },
    ];
  }
  game.closed = snapshot.status === 'final';
  return [
    ...stageWrites,
    ...checkpointWrites(
      game.id,
      before,
      events,
      snapshot,
      now,
      game.playback.pitchingDecisions(),
      game.playback.notablePlays(),
      false,
      game.playback.situationalStats(),
      game.playback.visualStats(),
    ),
    ...(game.closed ? game.playback.reviewWrites(game.id) : []),
    ...(game.closed ? (game.observer?.finish() ?? []) : []),
    ...(game.closed ? [{ farmDecision: { sourceGameId: game.id, now } }] : []),
  ];
}

function phaseTiming(
  runtime: SlateRuntime,
  fixture: FixtureRow,
  stored: ReturnType<typeof readStoredGame>,
  now: number,
  startDelayMs: number,
) {
  const { database, pitchMs, bootTime } = runtime;
  const accelerated = Boolean(
    runtime.fastForward ||
    pitchMs === 0 ||
    (!stored && fixture.scheduledAt !== null && fixture.scheduledAt < bootTime),
  );
  const delays = readPlaybackSettings(database, {
    leaguePitchMs: pitchMs,
    roundPauseMs: 30000,
    exhibitionPitchMs: 1500,
    warmupMs: 10000,
    wrapupMs: 2000,
  });
  const stage = stored?.stage ?? (stored || accelerated ? undefined : 'warming');
  const deadline = accelerated
    ? now
    : (restoredDeadline(database, fixture.id, stored) ??
      (stored ? now : now + delays.warmupMs + startDelayMs));
  return { accelerated, stage, deadline, wrapupMs: accelerated ? 0 : delays.wrapupMs };
}

function restoredDeadline(
  database: DatabaseSync,
  id: string,
  stored: ReturnType<typeof readStoredGame>,
) {
  if (!stored) return undefined;
  if (typeof stored.stageUntil === 'number') return stored.stageUntil;
  const pitch = database
    .prepare('SELECT next_play_at AS deadline FROM league_game_runs WHERE game_id=?')
    .get(id)?.deadline;
  return typeof pitch === 'number' ? pitch : undefined;
}

function verifyRestoredPlayback(
  playback: ReturnType<typeof createLeaguePlayback>,
  stored: ReturnType<typeof readStoredGame>,
  id: string,
) {
  if (!stored) return;
  if (JSON.parse(stored.snapshot).status === 'final' && playback.snapshot().status === 'playing') {
    if (playback.advance()) throw new Error('Terminal recovery unexpectedly produced a pitch.');
  }
  if (!matchesLiveCheckpoint(playback.snapshot(), stored.snapshot))
    throw new CheckpointMismatchError(id);
}

function resumeTimeWrite(game: CurrentGame): WriteOperation {
  return {
    sql: 'UPDATE league_game_runs SET next_play_at=? WHERE game_id=?',
    values: [game.closed ? null : Math.ceil(game.nextPitch), game.id],
  };
}
