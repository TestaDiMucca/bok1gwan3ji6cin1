import type { DatabaseSync } from 'node:sqlite';
import type { TeamSeasonTotalsResponse } from '#models/league/team-performance';
import { storedSummary, summarySeasonLines } from './roster-summary.ts';

export function readTeamSeasonTotals(db: DatabaseSync, seasonId: string): TeamSeasonTotalsResponse {
  const ready = Boolean(
    db.prepare('SELECT ready FROM stats_progress WHERE singleton=1').get()?.ready,
  );
  const teams = db
    .prepare(
      `SELECT team_id,batting,pitching,batting_missing,pitching_missing
    FROM stats_team_totals WHERE season_id=? AND phase='regular'`,
    )
    .all(seasonId)
    .map((row) => ({ teamId: String(row.team_id), ...summarySeasonLines(storedSummary(row)) }));
  return { ready, teams };
}
