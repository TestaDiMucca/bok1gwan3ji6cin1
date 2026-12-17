import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { HostPlayback } from '#server/league/running/host-playback';
import { requireSession } from '#server/routes/management/auth';
import { readSeason } from '#server/league/repository';
import {
  readOffseason,
  clubPolicy,
  readFrontOfficePolicy,
} from '#server/offseason/windows/repository';
import { object, invalid, missing } from '#server/management/errors';
import type { ClubPolicy } from '#data/offseason/market-policy';
import { activity } from '#server/management/accounts';
import {
  returnClubToAutomaticFunding,
  setManualClubBudget,
} from '#server/offseason/finance/funding';
import { committedSalaryBreakdown } from '#server/offseason/finance/ledger';
import { signingOrdinal } from '#server/offseason/finance/ordinals';
import { inTransaction } from '#server/storage/database';
import { registerCommissionerContracts } from '#server/routes/management/offseason/contracts';
import { readMarketReports } from '#server/offseason/pool/report';

export function registerOffseason(app: FastifyInstance, db: DatabaseSync, host: HostPlayback) {
  registerCommissionerContracts(app, db);
  const path = '/api/manage/leagues/:id/offseason';
  app.get<{ Params: { id: string } }>('/api/manage/leagues/:id/market-reports', (req) => {
    requireSession(db, req, true);
    return readMarketReports(db, req.params.id);
  });
  const awards = '/api/manage/leagues/:id/award-status';
  app.get<{ Params: { id: string } }>(awards, (req) => {
    requireSession(db, req);
    return (
      db
        .prepare(
          `SELECT a.season_id AS seasonId,a.reason FROM award_runs a
      JOIN seasons s ON s.id=a.season_id WHERE s.league_id=? AND a.status='blocked'
      ORDER BY s.number DESC LIMIT 1`,
        )
        .get(req.params.id) ?? null
    );
  });
  app.put<{ Params: { id: string } }>(awards, async (req) => {
    const { account } = requireSession(db, req);
    const row = object(req.body);
    const season = readSeason(db, req.params.id);
    if (!season || row.seasonId !== season.id) missing('Award operation not found.');
    await host.writeOffseason({ kind: 'award-retry', seasonId: season.id, now: Date.now() });
    activity(db, account.username, 'Retried season awards', req.params.id);
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>(path, (req) => {
    requireSession(db, req);
    const season = readSeason(db, req.params.id);
    return season ? readOffseason(db, season.id) : null;
  });
  app.put<{ Params: { id: string } }>(path, async (req) => {
    const { account } = requireSession(db, req);
    const row = object(req.body),
      season = readSeason(db, req.params.id);
    if (!season || row.seasonId !== season.id) missing('Offseason not found.');
    if (
      !['pause', 'resume', 'advance', 'retry'].includes(String(row.action)) ||
      !Number.isSafeInteger(row.revision)
    )
      invalid('Choose a valid offseason action and revision.');
    const action = row.action as 'pause' | 'resume' | 'advance' | 'retry';
    await host.writeOffseason({
      kind: 'control',
      seasonId: season.id,
      revision: Number(row.revision),
      action,
      now: Date.now(),
    });
    activity(
      db,
      account.username,
      action === 'retry' ? 'Retried roster repair' : `Offseason ${action}`,
      req.params.id,
    );
    return readOffseason(db, season.id);
  });
  const policy = '/api/manage/teams/:id/offseason-policy';
  app.get<{ Params: { id: string } }>(policy, (req) => {
    requireSession(db, req);
    if (!db.prepare('SELECT 1 FROM teams WHERE id=?').get(req.params.id))
      missing('Club not found.');
    return clubPolicy(db, req.params.id);
  });
  app.put<{ Params: { id: string } }>(policy, async (req) => {
    const { account } = requireSession(db, req),
      row = object(req.body);
    if (!Number.isSafeInteger(row.revision)) invalid('Choose a valid policy revision.');
    await host.writeOffseason({
      kind: 'policy',
      teamId: req.params.id,
      revision: Number(row.revision),
      policy: object(row.policy) as unknown as ClubPolicy,
    });
    activity(db, account.username, 'Updated club market policy', req.params.id);
    return clubPolicy(db, req.params.id);
  });
  const frontOffice = '/api/manage/teams/:id/front-office-policy';
  app.get<{ Params: { id: string } }>(frontOffice, (req) => {
    requireSession(db, req);
    if (!db.prepare('SELECT 1 FROM teams WHERE id=?').get(req.params.id))
      missing('Club not found.');
    return readFrontOfficePolicy(db, req.params.id);
  });
  app.put<{ Params: { id: string } }>(frontOffice, async (req) => {
    const { account } = requireSession(db, req),
      row = object(req.body);
    if (!Number.isSafeInteger(row.revision)) invalid('Choose a valid policy revision.');
    await host.writeOffseason({
      kind: 'front-office',
      teamId: req.params.id,
      revision: Number(row.revision),
      quirks: row.quirks,
    });
    activity(db, account.username, 'Updated front-office policy', req.params.id);
    return readFrontOfficePolicy(db, req.params.id);
  });
  const budget = '/api/manage/teams/:id/budget';
  app.get<{ Params: { id: string } }>(budget, (req) => {
    requireSession(db, req);
    return readBudget(db, req.params.id);
  });
  app.put<{ Params: { id: string } }>(budget, (req) => {
    const { account } = requireSession(db, req);
    const row = object(req.body);
    if (
      !Number.isSafeInteger(row.revision) ||
      typeof row.operationKey !== 'string' ||
      !/^[a-zA-Z0-9-]{8,100}$/.test(row.operationKey) ||
      typeof row.reason !== 'string' ||
      row.reason.trim().length < 5 ||
      row.reason.trim().length > 500
    )
      invalid('Enter a reason and current budget revision.');
    const revision = Number(row.revision);
    const reason = row.reason.trim();
    if (row.action === 'manual') {
      if (!Number.isSafeInteger(row.annualBudget) || Number(row.annualBudget) < 1)
        invalid('Enter a positive annual budget.');
      inTransaction(db, () => {
        const operationKey = `admin:${account.id}:${row.operationKey}`;
        const replayed = db
          .prepare('SELECT 1 FROM club_budget_adjustments WHERE operation_key=?')
          .get(operationKey);
        setManualClubBudget(
          db,
          req.params.id,
          Number(row.annualBudget),
          operationKey,
          Date.now(),
          revision,
        );
        if (!replayed)
          activity(db, account.username, `Set manual club budget (${reason})`, req.params.id);
      });
    } else if (row.action === 'automatic') {
      inTransaction(db, () => {
        const operationKey = `admin:${account.id}:${row.operationKey}`;
        const replayed = db
          .prepare('SELECT 1 FROM club_budget_adjustments WHERE operation_key=?')
          .get(operationKey);
        returnClubToAutomaticFunding(db, req.params.id, operationKey, Date.now(), revision);
        if (!replayed)
          activity(
            db,
            account.username,
            `Restored automatic club funding (${reason})`,
            req.params.id,
          );
      });
    } else {
      invalid('Choose manual or automatic funding.');
    }
    return readBudget(db, req.params.id);
  });
}

function readBudget(db: DatabaseSync, teamId: string) {
  const row = db
    .prepare(
      'SELECT annual_budget AS annualBudget,funding_mode AS fundingMode,revision FROM club_budgets WHERE team_id=?',
    )
    .get(teamId);
  if (!row) missing('Club budget not found.');
  const seasonOrdinal = signingOrdinal(db, teamId);
  const amounts = committedSalaryBreakdown(db, teamId, seasonOrdinal);
  const repairOverruns = Number(
    db
      .prepare(
        `SELECT coalesce(sum(budget_overrun),0) AS total FROM offseason_repair_receipts r
    WHERE r.employer_team_id=? AND r.outcome='generated' AND EXISTS(SELECT 1 FROM json_each(r.payload,'$.budgetBuckets') WHERE value=?)`,
      )
      .get(teamId, seasonOrdinal)?.total,
  );
  return {
    ...row,
    seasonOrdinal,
    committedSalary: amounts.total,
    releasedGuarantees: amounts.releasedSalary,
    reservedOffers: amounts.reservedSalary,
    repairOverruns,
  };
}
