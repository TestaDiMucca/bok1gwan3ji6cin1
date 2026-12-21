import { afterEach, expect, it } from 'vitest';
import {
  cancelSimulatorRun,
  closeAllSimulatorRuns,
  createSimulatorRun,
  listSimulatorRuns,
  readSimulatorReport,
  readSimulatorRunForOwner,
  replaySimulatorRun,
  rerunSimulator,
  startSimulatorCompletion,
  stepSimulatorRound,
} from './runtime.ts';
import { simulatorRoutesEnabled } from './routes.ts';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';

const worldId = 'simulator-test-world';
const ownerId = 'simulator-admin';

afterEach(async () => closeAllSimulatorRuns());

it('steps a disposable run through the normal writer and keeps the public preview allowlisted', async () => {
  using realWorld = openLeagueDatabase();
  initializeLeague(realWorld, { seed: 19, preset: 'short' });
  const originalPlayers = Number(realWorld.prepare('SELECT count(*) AS n FROM players').get()?.n);
  const created = await createSimulatorRun(worldId, ownerId, {
    seed: 19,
    poolSize: 1,
    scenario: 'neutral',
    expiringContracts: 1,
    trace: true,
  });

  expect(created).toMatchObject({ status: 'ready', phase: 'renewing', round: 0, poolSize: 1 });
  const stepped = await stepSimulatorRound(created.id, worldId, ownerId);
  expect(stepped).toMatchObject({ phase: 'renewing', round: 1, traceEnabled: true });
  expect(stepped.traceRows).toBeGreaterThan(0);
  expect(stepped.decisions.some(({ stage }) => stage === 'evaluation')).toBe(true);
  expect(replaySimulatorRun(created.id, worldId, ownerId).mode).toBe('replay');
  expect(JSON.stringify(stepped.spectatorPreview)).not.toMatch(
    /annualBudget|commitments|privateFarmPerformance|potential|valuation/,
  );
  expect(Number(realWorld.prepare('SELECT count(*) AS n FROM players').get()?.n)).toBe(
    originalPlayers,
  );
  expect(listSimulatorRuns(worldId, 'another-admin')).toEqual([]);

  const report = readSimulatorReport(created.id, worldId, ownerId) as {
    seed: number;
    fixture: { historicalEvidence: string };
  };
  expect(report.seed).toBe(19);
  expect(report.fixture.historicalEvidence).toContain('No historical evidence');
  await cancelSimulatorRun(created.id, worldId, ownerId);
  expect(listSimulatorRuns(worldId, ownerId)).toEqual([]);
});

it('repeats outcomes with trace on or off and publishes through the normal service', async () => {
  const config = {
    seed: 103,
    poolSize: 1,
    scenario: 'neutral' as const,
    expiringContracts: 1,
    trace: true,
  };
  const first = await createSimulatorRun(worldId, ownerId, config);
  const firstStartingState = (
    readSimulatorReport(first.id, worldId, ownerId) as { before: unknown }
  ).before;
  const completedFirst = await finish(first.id);

  const firstReport = readSimulatorReport(first.id, worldId, ownerId) as {
    publication: {
      state: string | null;
      error: string | null;
    };
  };
  expect(completedFirst.status).toBe('complete');
  expect(firstReport.publication).toMatchObject({ state: 'published', error: null });
  const rerun = await rerunSimulator(first.id, worldId, ownerId, { ...config, trace: false });
  expect(rerun.mode).toBe('rerun');
  const rerunStartingState = (
    readSimulatorReport(rerun.id, worldId, ownerId) as { before: unknown }
  ).before;
  expect(rerunStartingState).toEqual(firstStartingState);
  const completedRerun = await finish(rerun.id);
  expect(completedRerun.status).toBe('complete');
  expect(completedFirst.phase).toBe('published');
  expect(completedRerun.phase).toBe('published');
  expect(eventIdentity(completedRerun)).toEqual(eventIdentity(completedFirst));
  expect(
    completedRerun.clubs.map(({ initialRosterSize, fixedRosterCount }) => [
      initialRosterSize,
      fixedRosterCount,
    ]),
  ).toEqual(
    completedFirst.clubs.map(({ initialRosterSize, fixedRosterCount }) => [
      initialRosterSize,
      fixedRosterCount,
    ]),
  );
  expect(completedFirst.traceRows).toBeGreaterThan(0);
  expect(completedRerun.traceRows).toBe(0);
}, 150_000);

it('recovers a low-budget stingy club through audited minimum replacements and publishes', async () => {
  const created = await createSimulatorRun(worldId, ownerId, {
    seed: 97,
    poolSize: 1,
    scenario: 'low-budget',
    trace: true,
  });
  const completed = await finish(created.id);
  expect(completed.status).toBe('complete');
  expect(completed.phase).toBe('published');
  expect(completed.blockedReason).toBeNull();
  expect(completed.timeline.some(({ kind }) => kind === 'repair-blocked')).toBe(false);
}, 150_000);

it('disables the simulator route in production', () => {
  expect(simulatorRoutesEnabled('production')).toBe(false);
  expect(simulatorRoutesEnabled('staging')).toBe(false);
  expect(simulatorRoutesEnabled('development')).toBe(true);
  expect(simulatorRoutesEnabled('test')).toBe(true);
  expect(simulatorRoutesEnabled(undefined)).toBe(true);
});

it('defaults decision tracing off', async () => {
  const run = await createSimulatorRun(worldId, ownerId, {
    seed: 51,
    poolSize: 1,
    scenario: 'neutral',
  });
  expect(run.traceEnabled).toBe(false);
  expect(run.fixedRosterPercentage).toBe(90);
  expect(run.clubs).toHaveLength(10);
  expect(run.clubs.every(({ initialRosterSize }) => initialRosterSize === 25)).toBe(true);
  expect(run.clubs.every(({ fixedRosterCount }) => [22, 23].includes(fixedRosterCount))).toBe(true);
  expect(run.clubs.reduce((sum, { fixedRosterCount }) => sum + fixedRosterCount, 0)).toBe(225);
});

it('rejects fixed roster shares outside the supported range', async () => {
  await expect(
    createSimulatorRun(worldId, ownerId, {
      seed: 54,
      poolSize: 1,
      scenario: 'neutral',
      fixedRosterPercentage: 101,
    }),
  ).rejects.toThrow('Fixed roster percentage must be a whole number from 0 to 100.');
});

it('advances both standalone leagues as one simulator round', async () => {
  const created = await createSimulatorRun(worldId, ownerId, {
    seed: 52,
    poolSize: 1,
    scenario: 'multi-league',
  });
  expect(created.clubs.length).toBeGreaterThan(10);
  const stepped = await stepSimulatorRound(created.id, worldId, ownerId);
  expect(stepped.phase).toBe('renewing');
  expect(stepped.round).toBe(1);
  expect(stepped.clubs.length).toBe(created.clubs.length);
});

it('publishes both standalone league seasons through their normal requests', async () => {
  const created = await createSimulatorRun(worldId, ownerId, {
    seed: 53,
    poolSize: 1,
    scenario: 'multi-league',
  });
  const completed = await finish(created.id, 48_000);
  const report = readSimulatorReport(created.id, worldId, ownerId) as {
    publications: readonly { state: string | null }[];
  };
  expect(completed.status).toBe('complete');
  expect(report.publications).toHaveLength(2);
  expect(report.publications.every(({ state }) => state === 'published')).toBe(true);
}, 240_000);

async function finish(id: string, attempts = 24_000) {
  startSimulatorCompletion(id, worldId, ownerId);
  for (let attempt = 0; attempt < attempts; attempt++) {
    const run = readSimulatorRunForOwner(id, worldId, ownerId);
    if (run.status !== 'running') return run;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('The offseason simulator did not stop within its bounded run.');
}

function eventIdentity(run: Awaited<ReturnType<typeof createSimulatorRun>>) {
  return run.timeline.map(({ id, kind, player, team }) => [id, kind, player?.id, team.id]);
}
