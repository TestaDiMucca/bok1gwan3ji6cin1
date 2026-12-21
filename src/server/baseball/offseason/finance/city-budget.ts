import type { DatabaseSync } from 'node:sqlite';
import type { LeagueClass } from '#models/league/classification';
import type { WorldCity } from '#models/management';
import { cityBudgetFactor } from './allocation.ts';

export function rebaseCityBudget(
  db: DatabaseSync,
  teamId: string,
  before: { classification: LeagueClass; city: WorldCity },
  after: { classification: LeagueClass; city: WorldCity },
) {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='club_season_allocations'").get()) return;
  const ratio =
    cityBudgetFactor(after.classification, after.city) /
    cityBudgetFactor(before.classification, before.city);
  if (ratio === 1) return;
  db.prepare(
    'UPDATE club_budgets SET annual_budget=max(1, CAST(round(annual_budget * ?) AS INTEGER)),revision=revision+1 WHERE team_id=?',
  ).run(ratio, teamId);
}
