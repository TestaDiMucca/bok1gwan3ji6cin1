import type { DatabaseSync } from 'node:sqlite';
import type { FinancialOutlook } from '#models/financial-outlook';
import { committedSalaryBreakdown } from './ledger.ts';
import { readBudgetProjection, readPriorOfferProjections } from './funding.ts';

/** Read the club's existing ordinal clock without synchronizing or freezing funding. */
export function financialOutlook(db: DatabaseSync, teamId: string): FinancialOutlook {
  const latest = db
    .prepare(
      `SELECT o.ordinal,p.champion_team_id AS champion
    FROM club_season_ordinals o LEFT JOIN season_playoffs p ON p.season_id=o.season_id
    WHERE o.team_id=? ORDER BY o.ordinal DESC LIMIT 1`,
    )
    .get(teamId);
  const start = latest ? Number(latest.ordinal) + Number(latest.champion != null) : 1;
  const budget = db.prepare('SELECT annual_budget FROM club_budgets WHERE team_id=?').get(teamId);
  const projections =
    budget && Number(budget.annual_budget) > 0
      ? readBudgetProjection(db, teamId, start, 5, start)
      : [];
  const prior = readPriorOfferProjections(db, teamId);
  const rows = Array.from({ length: 5 }, (_, index) => {
    const ordinal = start + index;
    const projection = projections[index];
    const commitments = committedSalaryBreakdown(db, teamId, ordinal);
    const funding = projection?.annualBudget ?? null;
    return {
      ordinal,
      funding,
      source: !projection
        ? null
        : !projection.projected
          ? ('frozen' as const)
          : prior.has(ordinal)
            ? ('priorProjection' as const)
            : ('currentBudget' as const),
      sourceOrdinal: projection?.sourceOrdinal ?? null,
      active: commitments.activeSalary,
      released: commitments.releasedSalary,
      reserved: commitments.reservedSalary,
      available: funding === null ? null : funding - commitments.total,
    };
  });
  const income = db
    .prepare(
      `WITH periods AS (
    SELECT ordinal FROM club_season_ordinals WHERE team_id=?
    UNION SELECT ordinal FROM club_sponsorships WHERE team_id=?
  ) SELECT p.ordinal,
    (SELECT sum(r.milliunits)/1000.0 FROM club_ticket_receipts r
      JOIN scheduled_games g ON g.id=r.game_id JOIN club_season_ordinals o
      ON o.team_id=r.team_id AND o.season_id=g.season_id
      WHERE r.team_id=? AND o.ordinal=p.ordinal) AS tickets,
    (SELECT sum(s.amount) FROM club_sponsorships s WHERE s.team_id=? AND s.ordinal=p.ordinal) AS sponsorship
    FROM periods p WHERE p.ordinal<=? ORDER BY p.ordinal DESC LIMIT 5`,
    )
    .all(teamId, teamId, teamId, teamId, start);
  return {
    rows,
    income: income.map((r) => ({
      ordinal: Number(r.ordinal),
      ticketUnits: r.tickets == null ? null : Number(r.tickets),
      sponsorship: r.sponsorship == null ? null : Number(r.sponsorship),
    })),
  };
}
