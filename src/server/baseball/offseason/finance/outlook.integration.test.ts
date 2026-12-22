import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { committedSalaryBreakdown } from './ledger.ts';
import { financialOutlook } from './outlook.ts';

it('reads five local ordinals without changing allocations or commitments', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 71, preset: 'short' });
  const team = 'north-1';
  const before = db
    .prepare('SELECT * FROM club_season_allocations WHERE team_id=? ORDER BY club_season_ordinal')
    .all(team);
  const outlook = financialOutlook(db, team);
  expect(outlook.rows).toHaveLength(5);
  expect(outlook.rows[0].source).toBe('frozen');
  expect(outlook.rows[1].source).toMatch(/currentBudget|priorProjection|frozen/);
  for (const row of outlook.rows) {
    const ledger = committedSalaryBreakdown(db, team, row.ordinal);
    expect(row).toMatchObject({
      active: ledger.activeSalary,
      released: ledger.releasedSalary,
      reserved: ledger.reservedSalary,
      available: row.funding! - ledger.total,
    });
  }
  expect(
    db
      .prepare('SELECT * FROM club_season_allocations WHERE team_id=? ORDER BY club_season_ordinal')
      .all(team),
  ).toEqual(before);
  expect(db.isTransaction).toBe(false);
});
