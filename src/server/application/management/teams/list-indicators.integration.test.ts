import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { readManagedCohesion } from '#server/baseball/cohesion/roster';
import { committedSalary } from '#server/baseball/offseason/finance/ledger';
import { signingOrdinal } from '#server/baseball/offseason/finance/ordinals';
import { frontOfficePolicyRecord } from '#server/baseball/offseason/windows/repository';
import { managedTeamIndicators } from './list-indicators.ts';

it('shows the same team indicators as the cohesion and finance views', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 31, preset: 'short' });
  const id = String(
    db
      .prepare(
        `SELECT t.id FROM teams t JOIN divisions d ON d.id=t.division_id
      JOIN leagues l ON l.id=d.league_id WHERE l.competition_kind='ordinary' AND l.archived=0 LIMIT 1`,
      )
      .get()!.id,
  );
  const indicators = managedTeamIndicators(db)[id];
  const budget = Number(
    db.prepare('SELECT annual_budget FROM club_budgets WHERE team_id=?').get(id)?.annual_budget,
  );
  expect(indicators.quirks).toEqual(
    frontOfficePolicyRecord(db, id)
      .quirks.filter(({ strength }) => strength > 0)
      .map(({ key }) => key),
  );
  expect(indicators.cohesion).toBe(readManagedCohesion(db, id)?.band);
  expect(indicators.salaryShare).toBe(
    budget > 0 ? committedSalary(db, id, signingOrdinal(db, id)) / budget : undefined,
  );
});
