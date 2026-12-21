import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import { conflict, invalid, missing } from '#server/application/management/errors';
import type {
  OffseasonSimulatorConfig,
  OffseasonSimulatorRun,
  OffseasonSimulatorScenario,
} from '#models/offseason-simulator';
import { defaultFixedRosterPercentage } from '#models/offseason-simulator';
import { createWriteQueue } from '#server/infrastructure/storage/write-queue';
import { readDraft } from '#server/application/management/leagues/drafts';
import { publicationCandidates } from '#server/application/management/publication/requests';
import {
  openSimulatorFixture,
  createSimulatorFixture,
  simulatorStartTime,
  simulatorTraceLimits,
} from './fixture.ts';
import {
  readSimulatorRun,
  saveSimulatorBefore,
  simulatorReport,
  type SimulatorRunMetadata,
} from './read.ts';

const maxRuns = 3;
const maxRounds = 32;
const maxStepsPerRound = 5000;
const expiryMs = 60 * 60 * 1000;
const scenarios = new Set<OffseasonSimulatorScenario>([
  'neutral',
  'quirk-contrast',
  'scarce-coverage',
  'low-budget',
  'farm-medical',
  'multi-league',
]);

interface SimulatorRunContext {
  readonly metadata: Omit<SimulatorRunMetadata, 'requestedStatus' | 'transientBlockedReason'>;
  readonly config: OffseasonSimulatorConfig;
  readonly ownerId: string;
  readonly worldId: string;
  readonly directory: string;
  readonly db: DatabaseSync;
  readonly writer: ReturnType<typeof createWriteQueue>;
  expiresAt: number;
  now: number;
  requestedStatus: OffseasonSimulatorRun['status'];
  transientBlockedReason: string | null;
  pauseRequested: boolean;
  cancelRequested: boolean;
  disposed: boolean;
  active?: Promise<void>;
}

const runs = new Map<string, SimulatorRunContext>();

export async function createSimulatorRun(
  worldId: string,
  ownerId: string,
  input: OffseasonSimulatorConfig,
  mode: OffseasonSimulatorRun['mode'] = 'run',
) {
  expireRuns();
  const config = validateConfig(input);
  if (runs.size >= maxRuns) conflict('Close an existing simulator run before creating another.');
  const id = randomUUID();
  const directory = mkdtempSync(join(tmpdir(), 'baseball-offseason-simulator-'));
  let db: DatabaseSync | undefined;
  let writer: ReturnType<typeof createWriteQueue> | undefined;
  try {
    db = openSimulatorFixture(directory, config.seed);
    const sourceSeasonIds = createSimulatorFixture(db, id, config);
    const metadata = {
      id,
      seed: config.seed,
      poolSize: config.poolSize,
      scenario: config.scenario,
      mode,
      traceEnabled: config.trace ?? false,
      config,
      sourceSeasonIds,
    } as const;
    const before = readSimulatorRun(db, {
      ...metadata,
      requestedStatus: 'ready',
      transientBlockedReason: null,
    });
    saveSimulatorBefore(db, before.clubs);
    writer = createWriteQueue(resolve(directory, 'world.sqlite'));
    await writer.write(
      metadata.sourceSeasonIds.map((contractSeasonId) => ({
        contractSeasonId,
        now: simulatorStartTime,
      })),
    );
    const run: SimulatorRunContext = {
      metadata,
      config,
      ownerId,
      worldId,
      directory,
      db,
      writer,
      expiresAt: Date.now() + expiryMs,
      now: simulatorStartTime,
      requestedStatus: 'ready',
      transientBlockedReason: null,
      pauseRequested: false,
      cancelRequested: false,
      disposed: false,
    };
    runs.set(id, run);
    saveReport(run);
    return readView(run);
  } catch (error) {
    await writer?.close();
    db?.close();
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

export function readSimulatorRunForOwner(id: string, worldId: string, ownerId: string) {
  const run = ownedRun(id, worldId, ownerId);
  run.expiresAt = Date.now() + expiryMs;
  return readView(run);
}

export function replaySimulatorRun(id: string, worldId: string, ownerId: string) {
  const run = ownedRun(id, worldId, ownerId);
  return { ...readView(run), mode: 'replay' as const };
}

export function listSimulatorRuns(worldId: string, ownerId: string) {
  expireRuns();
  return [...runs.values()]
    .filter((run) => run.worldId === worldId && run.ownerId === ownerId && !run.disposed)
    .map(readView);
}

export async function stepSimulatorRound(id: string, worldId: string, ownerId: string) {
  const run = ownedRun(id, worldId, ownerId);
  assertIdle(run);
  run.requestedStatus = 'ready';
  const active = advanceRound(run);
  run.active = active;
  try {
    await active;
    saveReport(run);
    return readView(run);
  } finally {
    run.active = undefined;
    if (run.cancelRequested) await disposeRun(run);
  }
}

export function startSimulatorCompletion(id: string, worldId: string, ownerId: string) {
  const run = ownedRun(id, worldId, ownerId);
  if (run.active) {
    run.pauseRequested = false;
    run.requestedStatus = 'running';
    return readView(run);
  }
  run.cancelRequested = false;
  run.pauseRequested = false;
  run.requestedStatus = 'running';
  const active = finishRun(run);
  run.active = active;
  void active.finally(() => {
    run.active = undefined;
    if (run.cancelRequested) void disposeRun(run);
  });
  return readView(run);
}

export function pauseSimulatorRun(id: string, worldId: string, ownerId: string) {
  const run = ownedRun(id, worldId, ownerId);
  run.pauseRequested = true;
  if (!run.active) run.requestedStatus = 'paused';
  saveReport(run);
  return readView(run);
}

export async function cancelSimulatorRun(id: string, worldId: string, ownerId: string) {
  const run = ownedRun(id, worldId, ownerId);
  run.cancelRequested = true;
  run.pauseRequested = true;
  if (run.active) await run.active;
  await disposeRun(run);
}

export async function rerunSimulator(
  id: string,
  worldId: string,
  ownerId: string,
  config: OffseasonSimulatorConfig,
) {
  const previous = ownedRun(id, worldId, ownerId);
  return createSimulatorRun(worldId, ownerId, { ...previous.config, ...config }, 'rerun');
}

export function readSimulatorReport(id: string, worldId: string, ownerId: string) {
  const run = ownedRun(id, worldId, ownerId);
  saveReport(run);
  return simulatorReport(run.db, runMetadata(run));
}

export async function closeSimulatorRunsForWorld(worldId: string) {
  const selected = [...runs.values()].filter((run) => run.worldId === worldId);
  await Promise.all(selected.map((run) => cancelAndDispose(run)));
}

export async function closeAllSimulatorRuns() {
  await Promise.all([...runs.values()].map(cancelAndDispose));
}

async function cancelAndDispose(run: SimulatorRunContext) {
  run.cancelRequested = true;
  run.pauseRequested = true;
  if (run.active) await run.active.catch(() => {});
  await disposeRun(run);
}

async function finishRun(run: SimulatorRunContext) {
  try {
    for (let round = 0; round < maxRounds; round++) {
      if (run.cancelRequested || run.pauseRequested) break;
      const before = readView(run);
      if (before.status === 'blocked' || before.status === 'complete') return;
      await advanceRound(run);
      saveReport(run);
      const after = readView(run);
      if (after.status === 'blocked' || after.status === 'complete') return;
      await yieldTurn();
    }
    const finalState = offseasonState(run.db, run.metadata.sourceSeasonIds);
    if (
      !run.cancelRequested &&
      !run.pauseRequested &&
      !run.transientBlockedReason &&
      finalState.phase === 'ready' &&
      !finalState.blockedReason
    )
      await publishSeason(run);
    if (
      !run.cancelRequested &&
      !run.pauseRequested &&
      !run.transientBlockedReason &&
      readView(run).status !== 'complete'
    )
      run.transientBlockedReason = 'The simulator reached its step limit.';
  } catch (error) {
    run.transientBlockedReason = (error as Error).message;
  } finally {
    if (!run.cancelRequested) {
      run.requestedStatus = run.pauseRequested ? 'paused' : 'ready';
      saveReport(run);
    }
  }
}

async function advanceRound(run: SimulatorRunContext) {
  const before = readView(run);
  if (before.status === 'blocked' || before.status === 'complete') return;
  if (before.phase === 'ready') {
    await publishSeason(run);
    return;
  }
  const initialWindows = runWindows(run.db, run.metadata.sourceSeasonIds);
  for (let step = 0; step < maxStepsPerRound; step++) {
    if (run.cancelRequested) return;
    const state = offseasonState(run.db, run.metadata.sourceSeasonIds);
    if (state.blockedReason || state.phase === 'published') return;
    run.now = Math.max(run.now, nextDue(run.db) ?? run.now);
    await run.writer.write([
      {
        offseason: {
          kind: 'step',
          now: run.now,
          ...(run.metadata.traceEnabled && {
            diagnostics: { runId: run.metadata.id, ...simulatorTraceLimits },
          }),
        },
      },
    ]);
    const after = offseasonState(run.db, run.metadata.sourceSeasonIds);
    if (roundAdvanced(run.db, run.metadata.sourceSeasonIds, initialWindows)) return;
    if (after.phase === 'repair' && (before.phase !== 'repair' || after.blockedReason)) return;
    if (after.phase === 'ready' || after.phase === 'published' || after.blockedReason) return;
    if (step % 12 === 11) await yieldTurn();
  }
  run.transientBlockedReason = 'The simulator round exceeded its bounded writer steps.';
}

async function publishSeason(run: SimulatorRunContext) {
  for (const seasonId of run.metadata.sourceSeasonIds) {
    const leagueId = String(
      run.db.prepare('SELECT league_id FROM seasons WHERE id=?').get(seasonId)?.league_id,
    );
    const requestId = publicationRequestId(run.metadata.seed, leagueId);
    if (
      run.db.prepare('SELECT state FROM season_publication_requests WHERE id=?').get(requestId)
        ?.state === 'published'
    )
      continue;
    if (publicationCandidates(run.db).includes(requestId)) {
      await run.writer.write([{ publication: { kind: 'process', id: requestId, now: run.now } }]);
    } else {
      const draft = readDraft(run.db, leagueId);
      await run.writer.write([
        {
          publication: {
            kind: 'request',
            id: requestId,
            leagueId,
            revision: draft.revision,
            partnerRevision: null,
            period: 'next',
            actor: 'offseason-simulator',
            now: run.now,
          },
        },
      ]);
    }
    const request = run.db
      .prepare('SELECT state,error FROM season_publication_requests WHERE id=?')
      .get(requestId);
    if (request?.state !== 'published') {
      run.transientBlockedReason =
        (typeof request?.error === 'string' && request.error) ||
        'The normal publication service left this fixture queued.';
      return;
    }
  }
  run.requestedStatus = 'complete';
}

function runWindows(db: DatabaseSync, seasonIds: readonly string[]) {
  const rows = db
    .prepare(
      `SELECT season_id AS seasonId,phase,round,blocked_reason AS blockedReason
       FROM offseason_windows WHERE season_id IN (${seasonIds.map(() => '?').join(',')}) ORDER BY season_id`,
    )
    .all(...seasonIds);
  return rows.map((row) => ({
    seasonId: String(row.seasonId),
    phase: String(row.phase),
    round: Number(row.round),
    blockedReason: typeof row.blockedReason === 'string' ? row.blockedReason : null,
  }));
}

function offseasonState(db: DatabaseSync, seasonIds: readonly string[]) {
  const windows = runWindows(db, seasonIds);
  const pending = windows.filter(({ phase }) => !['ready', 'published'].includes(phase));
  const first = pending[0] ?? windows[0];
  const phase = windows.every(({ phase }) => phase === 'published')
    ? 'published'
    : pending.length
      ? String(first?.phase ?? 'preparing')
      : 'ready';
  return {
    phase,
    round: Number(first?.round ?? 0),
    blockedReason: windows.find(({ blockedReason }) => blockedReason)?.blockedReason ?? null,
  };
}

function roundAdvanced(
  db: DatabaseSync,
  seasonIds: readonly string[],
  initial: ReturnType<typeof runWindows>,
) {
  const current = runWindows(db, seasonIds);
  return initial.every(
    (window) =>
      !current.some(
        (entry) =>
          entry.seasonId === window.seasonId &&
          entry.phase === window.phase &&
          entry.round === window.round,
      ),
  );
}

function publicationRequestId(seed: number, leagueId: string) {
  return `sim-${seed}-${leagueId}-publication`;
}

function nextDue(db: DatabaseSync) {
  const row = db.prepare('SELECT next_due AS due FROM offseason_clock WHERE id=1').get();
  return row?.due === null || row?.due === undefined ? null : Number(row.due);
}

function runMetadata(run: SimulatorRunContext): SimulatorRunMetadata {
  return {
    ...run.metadata,
    requestedStatus: run.requestedStatus,
    transientBlockedReason: run.transientBlockedReason,
  };
}

function readView(run: SimulatorRunContext): OffseasonSimulatorRun {
  return readSimulatorRun(run.db, runMetadata(run));
}

function saveReport(run: SimulatorRunContext) {
  if (run.disposed) return;
  writeFileSync(
    join(run.directory, 'report.json'),
    JSON.stringify(simulatorReport(run.db, runMetadata(run))),
  );
}

function ownedRun(id: string, worldId: string, ownerId: string) {
  expireRuns();
  const run = runs.get(id);
  if (!run || run.disposed || run.worldId !== worldId || run.ownerId !== ownerId)
    missing('Simulator run not found.');
  run.expiresAt = Date.now() + expiryMs;
  return run;
}

function assertIdle(run: SimulatorRunContext) {
  if (run.active) conflict('Wait for the current simulator step to finish.');
}

function validateConfig(value: OffseasonSimulatorConfig): OffseasonSimulatorConfig {
  validateRequiredConfig(value);
  validateOptionalConfig(value);
  return {
    ...value,
    fixedRosterPercentage: value.fixedRosterPercentage ?? defaultFixedRosterPercentage,
    trace: value.trace ?? false,
  };
}

function validateRequiredConfig(value: OffseasonSimulatorConfig) {
  if (
    !Number.isInteger(value.seed) ||
    value.seed < 0 ||
    value.seed > 0xffffffff ||
    !Number.isInteger(value.poolSize) ||
    value.poolSize < 1 ||
    value.poolSize > 128 ||
    !scenarios.has(value.scenario)
  )
    invalid('Choose a valid seed, pool size, and scenario.');
}

function validateOptionalConfig(value: OffseasonSimulatorConfig) {
  if (
    value.fixedRosterPercentage !== undefined &&
    (!Number.isInteger(value.fixedRosterPercentage) ||
      value.fixedRosterPercentage < 0 ||
      value.fixedRosterPercentage > 100)
  )
    invalid('Fixed roster percentage must be a whole number from 0 to 100.');
  if (
    value.expiringContracts !== undefined &&
    (!Number.isInteger(value.expiringContracts) ||
      value.expiringContracts < 0 ||
      value.expiringContracts > 25)
  )
    invalid('Expiring contracts must be between 0 and 25.');
  if (
    value.minimumOfferFactor !== undefined &&
    (!Number.isFinite(value.minimumOfferFactor) ||
      value.minimumOfferFactor < 0 ||
      value.minimumOfferFactor > 2)
  )
    invalid('The player offer factor must be between 0 and 2.');
  if (
    value.annualBudget !== undefined &&
    (!Number.isSafeInteger(value.annualBudget) ||
      value.annualBudget < 1 ||
      value.annualBudget > 1_000_000)
  )
    invalid('The fixture budget must be between 1 and 1,000,000.');
}

function expireRuns() {
  const now = Date.now();
  for (const run of runs.values()) if (run.expiresAt <= now) void cancelAndDispose(run);
}

async function disposeRun(run: SimulatorRunContext) {
  if (run.disposed) return;
  run.disposed = true;
  runs.delete(run.metadata.id);
  try {
    await run.writer.close();
  } finally {
    try {
      run.db.close();
    } finally {
      rmSync(run.directory, { recursive: true, force: true });
    }
  }
}
