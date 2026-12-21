import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { invalid, object } from '#server/application/management/errors';
import { requireSession } from '#server/web/routes/management/auth';
import type { OffseasonSimulatorConfig } from '#models/offseason-simulator';
import {
  cancelSimulatorRun,
  closeSimulatorRunsForWorld,
  createSimulatorRun,
  listSimulatorRuns,
  pauseSimulatorRun,
  readSimulatorReport,
  readSimulatorRunForOwner,
  replaySimulatorRun,
  rerunSimulator,
  startSimulatorCompletion,
  stepSimulatorRound,
} from './runtime.ts';

export function simulatorRoutesEnabled(environment = process.env.NODE_ENV) {
  return environment === undefined || environment === 'development' || environment === 'test';
}

export function registerOffseasonSimulator(
  app: FastifyInstance,
  db: DatabaseSync,
  worldId: string,
) {
  const path = '/api/manage/offseason-simulator';
  app.addHook('onClose', async () => closeSimulatorRunsForWorld(worldId));
  app.get(path, (req) => {
    const { account } = requireSession(db, req, true);
    return { runs: listSimulatorRuns(worldId, account.id) };
  });
  app.post(path, async (req, reply) => {
    const { account } = requireSession(db, req, true);
    const run = await createSimulatorRun(worldId, account.id, configFrom(req.body));
    return reply.code(201).send({ run });
  });
  app.get<{ Params: { runId: string } }>(`${path}/:runId`, (req) => {
    const { account } = requireSession(db, req, true);
    return { run: readSimulatorRunForOwner(req.params.runId, worldId, account.id) };
  });
  app.get<{ Params: { runId: string } }>(`${path}/:runId/replay`, (req) => {
    const { account } = requireSession(db, req, true);
    return { run: replaySimulatorRun(req.params.runId, worldId, account.id) };
  });
  app.get<{ Params: { runId: string } }>(`${path}/:runId/report`, (req, reply) => {
    const { account } = requireSession(db, req, true);
    const report = readSimulatorReport(req.params.runId, worldId, account.id);
    return reply
      .header('content-type', 'application/json; charset=utf-8')
      .header('content-disposition', 'attachment; filename="offseason-simulator-report.json"')
      .send(report);
  });
  app.post<{ Params: { runId: string } }>(`${path}/:runId/step`, async (req) => {
    const { account } = requireSession(db, req, true);
    return {
      run: await stepSimulatorRound(req.params.runId, worldId, account.id),
    };
  });
  app.post<{ Params: { runId: string } }>(`${path}/:runId/complete`, (req) => {
    const { account } = requireSession(db, req, true);
    return { run: startSimulatorCompletion(req.params.runId, worldId, account.id) };
  });
  app.post<{ Params: { runId: string } }>(`${path}/:runId/pause`, (req) => {
    const { account } = requireSession(db, req, true);
    return { run: pauseSimulatorRun(req.params.runId, worldId, account.id) };
  });
  app.post<{ Params: { runId: string } }>(`${path}/:runId/rerun`, async (req, reply) => {
    const { account } = requireSession(db, req, true);
    const run = await rerunSimulator(req.params.runId, worldId, account.id, configFrom(req.body));
    return reply.code(201).send({ run });
  });
  app.delete<{ Params: { runId: string } }>(`${path}/:runId`, async (req, reply) => {
    const { account } = requireSession(db, req, true);
    await cancelSimulatorRun(req.params.runId, worldId, account.id);
    return reply.code(204).send();
  });
}

function configFrom(value: unknown): OffseasonSimulatorConfig {
  const body = object(value);
  const seed = integer(body.seed, 'seed');
  const poolSize = integer(body.poolSize, 'pool size');
  const scenario = body.scenario;
  if (
    scenario !== 'neutral' &&
    scenario !== 'quirk-contrast' &&
    scenario !== 'scarce-coverage' &&
    scenario !== 'low-budget' &&
    scenario !== 'farm-medical' &&
    scenario !== 'multi-league'
  )
    invalid('Choose a simulator scenario.');
  return {
    seed,
    poolSize,
    scenario,
    ...(body.fixedRosterPercentage !== undefined && {
      fixedRosterPercentage: integer(body.fixedRosterPercentage, 'fixed roster percentage'),
    }),
    ...(body.expiringContracts !== undefined && {
      expiringContracts: integer(body.expiringContracts, 'expiring contracts'),
    }),
    ...(body.minimumOfferFactor !== undefined && {
      minimumOfferFactor: finiteNumber(body.minimumOfferFactor, 'player offer factor'),
    }),
    ...(body.annualBudget !== undefined && {
      annualBudget: integer(body.annualBudget, 'annual budget'),
    }),
    trace: body.trace === true,
  };
}

function integer(value: unknown, label: string) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) invalid(`Enter a whole number for ${label}.`);
  return parsed;
}

function finiteNumber(value: unknown, label: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) invalid(`Enter a number for ${label}.`);
  return parsed;
}
